import asyncio
import os
import sys
import tempfile
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'vendor'))
os.environ['GOOFISH_NO_CHROME_BOOTSTRAP'] = '1'
os.environ['GOOFISH_AUTO_REFRESH_TOKEN'] = '0'
import worker  # noqa: E402
from goofish_cli.core import Session, mtop  # noqa: E402
from goofish_cli.core.errors import AuthRequiredError  # noqa: E402
from goofish_cli.core.session import write_cookies_json  # noqa: E402

NOW_MS = int(time.time() * 1000)
DAY_MS = 86400 * 1000


def records(**values):
    """把键值对转成 .goofish.com 下的 cookie 记录。"""
    return [dict(name=k, value=str(v), domain='.goofish.com', path='/') for k, v in values.items()]


class SilentLogin(unittest.TestCase):
    def setUp(self):
        """准备一份隔离的登录态和假的 mtop 接口。"""
        self.tmp = tempfile.TemporaryDirectory()
        self.path = Path(self.tmp.name) / 'cookies.json'
        os.environ['GOOFISH_COOKIES_PATH'] = str(self.path)
        self.calls = []
        self.requests = 0

        def fake_call(session, api='x', data=None, **kwargs):
            cookie2 = session.http.cookies.get('cookie2')
            self.calls.append(cookie2)
            if cookie2 == 'expired':
                raise AuthRequiredError('FAIL_SYS_SESSION_EXPIRED::Session过期')
            return {'ret': ['SUCCESS::调用成功']}

        self.original = mtop.call
        mtop.call = fake_call
        worker._install_cookie_persist()

    def tearDown(self):
        """还原 mtop 接口并清理临时目录。"""
        mtop.call = self.original
        os.environ.pop('GOOFISH_COOKIES_PATH', None)
        self.tmp.cleanup()

    def login(self, **overrides):
        """写入一份带长期凭证的登录态并加载。"""
        values = dict(unb='1', cookie2='old', _m_h5_tk='tk_1', havana_lgc2_77='lgc',
                      havana_lgc_exp=NOW_MS + 30 * DAY_MS)
        values.update(overrides)
        write_cookies_json(self.path, records(**values))
        return Session.load()

    def renew_ok(self, current):
        """模拟续登成功：换发 cookie2 并写入疲劳窗口。"""
        self.requests += 1
        flat = worker._cookie_value_map(current)
        flat.update(cookie2='new', sdkSilent=str(NOW_MS + DAY_MS))
        return records(**flat), ''

    def renew_fail(self, current):
        """模拟续登失败。"""
        self.requests += 1
        return [], 'silentHasLogin 未成功'

    def disk(self):
        """读取磁盘上的登录态。"""
        return worker._read_cookie_state(self.path)[0]

    def test_branch_selection(self):
        """长期凭证决定续登分支，sdkSilent 决定日常续登时机。"""
        self.assertIsNone(worker._silent_login_params({}, NOW_MS))
        self.assertIsNone(worker._silent_login_params({'havana_lgc_exp': str(NOW_MS - 1)}, NOW_MS))
        self.assertEqual(worker._silent_login_params({'havana_lgc_exp': str(NOW_MS + 1)}, NOW_MS)['ltl'], 'true')
        self.assertEqual(worker._silent_login_params({'cookie3_bak_exp': str(NOW_MS + 1)}, NOW_MS)['c2r'], 'true')
        flat = {'havana_lgc_exp': str(NOW_MS + DAY_MS), 'sdkSilent': str(NOW_MS + 1)}
        self.assertFalse(worker._silent_login_due(flat, NOW_MS))
        self.assertTrue(worker._silent_login_due(flat, NOW_MS + 2))

    def test_periodic_renewal_persists_and_syncs_archive(self):
        """到期后自动续登、写盘并同步账号归档。"""
        archive = self.path.parent / 'accounts' / '1.json'
        write_cookies_json(archive, records(unb='1', cookie2='old', _m_h5_tk='tk_1'))
        session = self.login()
        with patch.object(worker, '_request_silent_login', self.renew_ok):
            mtop.call(session, api='x', data={})
            mtop.call(session, api='x', data={})
        self.assertEqual(self.requests, 1)
        self.assertEqual(self.disk()['cookie2'], 'new')
        self.assertEqual(worker._read_cookie_state(archive)[0]['cookie2'], 'new')
        self.assertTrue(worker._read_silent_state(self.path, '1')['rotatedAt'])

    def test_fatigue_window_skips_periodic_renewal(self):
        """sdkSilent 未到期时不做日常续登。"""
        session = self.login(sdkSilent=NOW_MS + DAY_MS)
        with patch.object(worker, '_request_silent_login', self.renew_ok):
            mtop.call(session, api='x', data={})
        self.assertEqual(self.requests, 0)

    def test_expired_session_renews_inside_fatigue_window(self):
        """会话过期时跳过疲劳窗口续登，并重试原请求。"""
        session = self.login(cookie2='expired', sdkSilent=NOW_MS + DAY_MS)
        with patch.object(worker, '_request_silent_login', self.renew_ok):
            self.assertEqual(mtop.call(session, api='x', data={})['ret'][0][:7], 'SUCCESS')
        self.assertEqual(self.requests, 1)
        self.assertEqual(self.calls[-1], 'new')

    def test_failed_renewal_keeps_disk_and_cools_down(self):
        """续登失败不改登录态，冷却期内不再请求。"""
        session = self.login(cookie2='expired', sdkSilent=NOW_MS + DAY_MS)
        with patch.object(worker, '_request_silent_login', self.renew_fail):
            for _ in range(2):
                with self.assertRaises(AuthRequiredError):
                    mtop.call(session, api='x', data={})
        self.assertEqual(self.requests, 1)
        self.assertEqual(self.disk()['cookie2'], 'expired')

    def test_stale_session_adopts_newer_login(self):
        """别的进程已续登时，旧会话直接接过盘上的新登录态。"""
        session = self.login(cookie2='expired', sdkSilent=NOW_MS + DAY_MS)
        self.login(cookie2='newer', sdkSilent=NOW_MS + DAY_MS)
        with patch.object(worker, '_request_silent_login', self.renew_ok):
            mtop.call(session, api='x', data={})
        self.assertEqual(self.requests, 0)
        self.assertEqual(session.http.cookies.get('cookie2'), 'newer')

    def test_refresh_uses_silent_login_before_browser(self):
        """过期续期优先走静默续登，不开浏览器。"""
        self.login(cookie2='expired', sdkSilent=NOW_MS + DAY_MS)
        with patch.object(worker, '_request_silent_login', self.renew_ok), \
                patch.object(worker, '_refresh_session', side_effect=AssertionError('browser')), \
                patch.object(worker, '_clear_refresh_failure'):
            self.assertTrue(worker.refresh_session()['silent'])

    def test_merge_keeps_long_login(self):
        """合并响应时更新新值，并保留长期凭证。"""
        import requests
        jar = requests.cookies.RequestsCookieJar()
        jar.set('cookie2', 'new', domain='.goofish.com', path='/')
        merged = worker._cookie_value_map(worker._merge_cookie_jar(
            records(cookie2='old', havana_lgc2_77='lgc', KLNotice='1'), jar))
        self.assertEqual(merged, {'cookie2': 'new', 'havana_lgc2_77': 'lgc'})


class FakeFrame:
    def __init__(self, context, page):
        self.url = 'https://passport.goofish.com/mini_login.htm'
        self.context, self.page, self.clicks = context, page, 0

    async def evaluate(self, script):
        """模拟点击「保持」后下发长期凭证并跳回首页。"""
        self.clicks += 1
        self.context.items += records(havana_lgc2_77='lgc')
        self.page.url = worker.SITE_HOME_URL
        return True


class KeepLogin(unittest.TestCase):
    def make(self, **values):
        """构造停在登录页的假浏览器。"""
        context = SimpleNamespace(items=records(**values))

        async def cookies():
            return context.items

        context.cookies = cookies
        page = SimpleNamespace(url='https://www.goofish.com/login')
        page.frames = [FakeFrame(context, page)]
        return page, context

    def test_clicks_keep_and_waits_for_long_login(self):
        """看到确认框就点「保持」，并等到长期凭证。"""
        page, context = self.make(unb='1', KLNotice='1')
        self.assertTrue(asyncio.run(worker._confirm_keep_login(page, context, timeout=3)))
        self.assertEqual(page.frames[0].clicks, 1)

    def test_returns_when_site_already_left_login(self):
        """站点已自行跳走时不再等待。"""
        page, context = self.make(unb='1')
        page.url = worker.SITE_HOME_URL
        self.assertFalse(asyncio.run(worker._confirm_keep_login(page, context, timeout=3)))
        self.assertEqual(page.frames[0].clicks, 0)


if __name__ == '__main__':
    unittest.main()
