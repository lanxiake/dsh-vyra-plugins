import { useEffect, useRef, useState } from 'react'
import { Link } from '../../router.jsx'
import { useI18n } from '../../i18n/index.jsx'
import { useTheme } from '../../hooks/useTheme.js'
import { SITE } from '../../logic/site.js'

function ThemeIcon({ theme }) {
  if (theme === 'light') {
    return (
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
      </svg>
    )
  }
  if (theme === 'dark') {
    return (
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11Z" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2.5" y="3.5" width="19" height="14" rx="2" />
      <path d="M8 20.5h8M12 17.5v3" />
    </svg>
  )
}

export default function Header({ path }) {
  const { lang, setLang, t } = useI18n()
  const { theme, mode, setMode } = useTheme()
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef(null)

  useEffect(() => {
    if (!menuOpen) return undefined
    const onDown = (event) => {
      if (menuRef.current && !menuRef.current.contains(event.target)) setMenuOpen(false)
    }
    const onKey = (event) => {
      if (event.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [menuOpen])

  const browseActive = path === '/plugins' || path.startsWith('/plugins/')
  const scenariosActive = path === '/scenarios'
  const docsActive = path === '/docs'

  return (
    <header className="header">
      <div className="header-inner">
        <Link to="/" className="brand">
          <span className="brand-mark" aria-hidden="true">V</span>
          <span className="brand-name">Vyra × DSH</span>
        </Link>

        <nav className="nav" aria-label={t('nav.label')}>
          <Link
            to="/plugins"
            className={`nav-link${browseActive ? ' active' : ''}`}
            aria-current={browseActive ? 'page' : undefined}
          >
            {t('nav.browse')}
          </Link>
          <Link
            to="/scenarios"
            className={`nav-link nav-scenarios${scenariosActive ? ' active' : ''}`}
            aria-current={scenariosActive ? 'page' : undefined}
          >
            {t('nav.scenarios')}
          </Link>
          <Link
            to="/docs"
            className={`nav-link${docsActive ? ' active' : ''}`}
            aria-current={docsActive ? 'page' : undefined}
          >
            {t('nav.docs')}
          </Link>
          <a className="nav-link nav-github" href={SITE.repoUrl} target="_blank" rel="noopener noreferrer">
            {t('nav.github')}
          </a>
        </nav>

        <div className="header-actions">
          <button
            className="ghost lang-button"
            type="button"
            onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')}
            title={lang === 'zh' ? 'Switch to English' : '切换到中文'}
            aria-label={lang === 'zh' ? 'Switch to English' : '切换到中文'}
          >
            {lang === 'zh' ? '中' : 'EN'}
          </button>

          <div className="theme-menu-wrap" ref={menuRef}>
            <button
              className="ghost theme-button"
              type="button"
              onClick={() => setMenuOpen((open) => !open)}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-label={t('theme.label')}
              title={t('theme.label')}
            >
              <ThemeIcon theme={theme} />
            </button>
            {menuOpen && (
              <div className="theme-menu" role="menu" aria-label={t('theme.label')}>
                {[
                  { key: 'auto', label: t('theme.auto') },
                  { key: 'dark', label: t('theme.dark') },
                  { key: 'light', label: t('theme.light') },
                ].map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    role="menuitemradio"
                    aria-checked={mode === item.key}
                    className={`theme-option${mode === item.key ? ' active' : ''}`}
                    onClick={() => {
                      setMode(item.key)
                      setMenuOpen(false)
                    }}
                  >
                    <ThemeIcon theme={item.key} />
                    <span>{item.label}</span>
                    {mode === item.key && <span className="theme-check" aria-hidden="true">✓</span>}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  )
}
