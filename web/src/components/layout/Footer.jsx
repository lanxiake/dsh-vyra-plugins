import { CONTACT, SITE } from '../../logic/site.js'
import { useI18n } from '../../i18n/index.jsx'

export default function Footer() {
  const { t } = useI18n()

  return (
    <footer className="footer">
      <div className="footer-inner">
        <section className="contact">
          <div className="contact-info">
            <h2 className="contact-title">{t('footer.contactTitle')}</h2>
            <ul className="contact-list">
              <li>
                <span className="contact-key">{t('footer.email')}</span>
                <a href={`mailto:${CONTACT.email}`}>{CONTACT.email}</a>
              </li>
              <li>
                <span className="contact-key">{t('footer.qq')}</span>
                <a href={CONTACT.qqGroupUrl} target="_blank" rel="noopener noreferrer">
                  {t('footer.qqJoin')} ↗
                </a>
              </li>
            </ul>
            <p className="contact-hint">{t('footer.qqHint')}</p>
          </div>
          <a
            className="contact-qr"
            href={CONTACT.qqGroupUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={t('footer.qrAlt')}
          >
            <img src={CONTACT.qqQr} alt={t('footer.qrAlt')} width="96" height="96" loading="lazy" />
          </a>
        </section>
        <div className="footer-bottom">
          <span>MIT · Vyra</span>
          <a href={SITE.repoUrl} target="_blank" rel="noopener noreferrer">
            github.com/{SITE.repo}
          </a>
        </div>
      </div>
    </footer>
  )
}
