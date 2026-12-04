import { Link } from 'react-router-dom'
import { Calculator } from 'lucide-react'
import BrandMark from '../ui/BrandMark'

export default function BlogCta({ compact = false }) {
    return (
        <section className={`blg-cta${compact ? ' blg-cta--compact' : ''}`}>
            <BrandMark size={28} />
            <h2>Quanto vai ser o seu DAS?</h2>
            <p>Simule em 1 minuto e veja quanto falta para o limite do MEI. Grátis.</p>
            <Link to="/simular" className="blg-btn blg-btn--light"><Calculator size={16} aria-hidden="true" />Simular agora</Link>
        </section>
    )
}
