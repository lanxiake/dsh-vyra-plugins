import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'vendor'))
import worker


class Rotation(unittest.TestCase):
    def test_scoped_session_rotation(self):
        import requests
        session = SimpleNamespace(http=requests.Session(), cookie_records=[
            dict(name='cookie2', value='other', domain='.taobao.com', path='/'),
            dict(name='cookie2', value='old', domain='.goofish.com', path='/'),
        ])
        session.http.cookies.update({'cookie2': 'old', '_m_h5_tk': 'token'})
        def call(session):
            session.http.cookies.set('cookie2', 'new', domain='.goofish.com', path='/')
        self.run_call(session, call)
        self.assertEqual(session.http.cookies.get('cookie2'), 'new')
        self.assertEqual([r['value'] for r in session.cookie_records if r['name'] == 'cookie2'],
                         ['other', 'new'])

    def test_token_retry_with_current_cli_signature(self):
        jar = {'_m_h5_tk': 'old'}
        session = SimpleNamespace(http=SimpleNamespace(cookies=jar))

        def call(session, *, _auto_refresh):
            if jar['_m_h5_tk'] == 'old':
                jar['_m_h5_tk'] = 'new'
                raise AuthRequiredError('FAIL_SYS_TOKEN_EXOIRED')
            return 'ok'

        self.assertEqual(self.run_call(session, call, _auto_refresh=False), 'ok')

    def run_call(self, session, call, **kwargs):
        mtop = SimpleNamespace(call=call)
        core = SimpleNamespace(mtop=mtop)
        modules = {'goofish_cli': SimpleNamespace(core=core), 'goofish_cli.core': core,
                   'goofish_cli.core.mtop': mtop,
                   'goofish_cli.core.errors': SimpleNamespace(AuthRequiredError=AuthRequiredError)}
        with patch.dict(sys.modules, modules), patch.object(worker, '_persist_cookies') as save:
            worker._install_cookie_persist()
            result = mtop.call(session, **kwargs)
            save.assert_called_once_with(session)
            return result


class AuthRequiredError(Exception):
    pass


if __name__ == '__main__':
    unittest.main()
