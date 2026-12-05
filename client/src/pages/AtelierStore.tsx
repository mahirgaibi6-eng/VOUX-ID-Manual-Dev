import { useEffect, useRef, useState } from 'react';
import './atelier-store.css';

type Product = { name: string; category: string; price: number; image: string; tone: string; note: string };
const products: Product[] = [
  { name: 'The Form Hoodie', category: 'HEAVYWEIGHT BRUSHED COTTON', price: 148, image: 'photo-1556821840-3a63f95609a7', tone: '#a9a69f', note: 'A familiar shape, considered again.' },
  { name: 'Studio Overshirt', category: 'COMPACT COTTON TWILL', price: 228, image: 'photo-1591047139829-d91aecb6caea', tone: '#77776f', note: 'Built for the in-between.' },
  { name: 'Everyday Trouser', category: 'RECYCLED WOOL BLEND', price: 198, image: 'photo-1506629905607-d9a3c1f3e3c7', tone: '#77766e', note: 'Movement, without the noise.' },
  { name: 'Relaxed Knit', category: 'ORGANIC COTTON KNIT', price: 178, image: 'photo-1576566588028-4147f3842f27', tone: '#b7aa98', note: 'Softness with a little structure.' },
  { name: 'Field Jacket', category: 'WATER-RESISTANT COTTON', price: 348, image: 'photo-1544923246-77307dd654cb', tone: '#66665e', note: 'A layer for the long way home.' },
];
const sizes = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];
const photo = (id: string, width = 800) => `https://images.unsplash.com/${id}?auto=format&fit=crop&w=${width}&q=82`;

export function AtelierStore() {
  const [selected, setSelected] = useState<Product | null>(null);
  const [size, setSize] = useState('');
  const [cart, setCart] = useState<{ product: Product; size: string }[]>([]);
  const [cartOpen, setCartOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [parallax, setParallax] = useState({ x: 0, y: 0 });
  const rack = useRef<HTMLDivElement>(null);
  const reduced = useRef(false);
  useEffect(() => {
    const previousTitle = document.title;
    document.title = 'FORME — Considered Essentials';
    const media = window.matchMedia('(prefers-reduced-motion: reduce), (max-width: 700px)');
    const updateMotion = () => {
      reduced.current = media.matches;
      if (media.matches) setParallax({ x: 0, y: 0 });
    };
    updateMotion();
    media.addEventListener('change', updateMotion);
    return () => {
      document.title = previousTitle;
      media.removeEventListener('change', updateMotion);
    };
  }, []);
  useEffect(() => {
    if (!selected && !guideOpen && !cartOpen) return;
    function closeOverlay(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      if (guideOpen) setGuideOpen(false);
      else if (selected) setSelected(null);
      else setCartOpen(false);
    }
    window.addEventListener('keydown', closeOverlay);
    return () => window.removeEventListener('keydown', closeOverlay);
  }, [selected, guideOpen, cartOpen]);
  const total = cart.reduce((sum, item) => sum + item.product.price, 0);
  const moveRack = (direction: number) => rack.current?.scrollBy({ left: direction * 340, behavior: reduced.current ? 'instant' : 'smooth' });
  const addToCart = () => { if (!selected || !size) return; setCart((items) => [...items, { product: selected, size }]); setSelected(null); setSize(''); setCartOpen(true); };
  const onHeroMove = (event: React.MouseEvent<HTMLElement>) => {
    if (reduced.current) return;
    const rect = event.currentTarget.getBoundingClientRect();
    setParallax({ x: (event.clientX - rect.left - rect.width / 2) / rect.width * 8, y: (event.clientY - rect.top - rect.height / 2) / rect.height * 6 });
  };
  return <main className="atelier-store">
    <div className="store-announcement">COMPLIMENTARY SHIPPING ON ORDERS OVER $250 <span>·</span> COMPOSED TO LAST</div>
    <header className="store-nav"><button className="store-menu" onClick={() => setMenuOpen(!menuOpen)} aria-label="Toggle menu">{menuOpen ? 'CLOSE' : 'MENU'} <span>☰</span></button><a className="store-wordmark" href="#top">FORME<span>®</span></a><nav className={menuOpen ? 'nav-open' : ''}><a href="#collection" onClick={() => setMenuOpen(false)}>SHOP</a><a href="#story" onClick={() => setMenuOpen(false)}>OUR APPROACH</a><a href="#journal" onClick={() => setMenuOpen(false)}>JOURNAL</a></nav><button className="bag-button" onClick={() => setCartOpen(true)}>BAG <span>{cart.length.toString().padStart(2, '0')}</span></button></header>
    <section className="store-hero" id="top" onMouseMove={onHeroMove} onMouseLeave={() => setParallax({ x: 0, y: 0 })}>
      <div className="hero-film" style={{ transform: `scale(1.04) translate3d(${parallax.x}px, ${parallax.y}px, 0)` }}><video className="hero-video" autoPlay muted loop playsInline preload="none" poster={photo('photo-1539109136881-3be0616acf4b', 1800)} aria-label="Editorial fashion film"><source src="https://videos.pexels.com/video-files/3769033/3769033-hd_1920_1080_25fps.mp4" type="video/mp4" /></video><div className="hero-image-fallback" /></div>
      <div className="hero-shade" /><div className="hero-meta"><span>FORME STUDIO / 01</span><span>NEW YORK · COPENHAGEN</span></div><div className="hero-copy"><p>THE SHAPE OF WHAT STAYS</p><h1>Less, but<br /><em>considered.</em></h1><a href="#collection" className="hero-link">DISCOVER THE COLLECTION <span>↘</span></a></div><div className="hero-foot"><span>01 — 05 / AUTUMN ‘25</span><span>IN GOOD FORM, ALWAYS</span><span>SCROLL TO EXPLORE ↓</span></div>
    </section>
    <section className="collection-section" id="collection"><div className="collection-heading"><div><p className="section-kicker">THE AUTUMN EDIT · 2025</p><h2>Objects for<br /><i>every day.</i></h2></div><div className="collection-side"><p>Quiet pieces with a point of view.<br />Designed to be worn, and worn again.</p><div className="rack-arrows"><button onClick={() => moveRack(-1)} aria-label="Previous garments">←</button><button onClick={() => moveRack(1)} aria-label="Next garments">→</button></div></div></div>
      <div className="rack-shell"><div className="rack-rail"><span>FORME / AUTUMN 25</span><i /><span>01—05</span></div><div className="rack-track" ref={rack} onWheel={(event) => { if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) event.currentTarget.scrollLeft += event.deltaY; }}>{products.map((product, index) => <button className="garment-card" key={product.name} onClick={() => { setSelected(product); setSize(''); }}><span className="garment-number">0{index + 1}</span><span className="garment-image" style={{ backgroundColor: product.tone }}><img loading="lazy" src={photo(product.image, 740)} alt={product.name} /><span className="image-shadow" /></span><span className="garment-info"><span><b>{product.name}</b><small>{product.category}</small></span><b>${product.price}</b></span><span className="garment-open">VIEW PIECE ↗</span></button>)}</div></div><div className="rack-caption"><span>MADE WITH INTENTION. WORN WITHOUT ONE.</span><span>DRAG TO EXPLORE →</span></div>
    </section>
    <section className="story-section" id="story"><div className="story-image"><img loading="lazy" src={photo('photo-1529139574466-a303027c1d8b', 1200)} alt="Model wearing a quiet, sculptural silhouette" /><span>STUDY Nº 014 · COPENHAGEN</span></div><div className="story-copy"><p className="section-kicker">A DIFFERENT KIND OF MORE</p><h2>Good clothes<br />make room<br /><i>for living.</i></h2><p>We start with the things you reach for most. Thoughtful materials, familiar forms, and the details you only notice after a hundred wears.</p><a href="#journal">A NOTE ON HOW WE MAKE <span>↗</span></a></div></section>
    <section className="newsletter" id="journal"><span>LETTERS FROM THE STUDIO</span><h2>Only when we have<br /><i>something to say.</i></h2><form onSubmit={(e) => { e.preventDefault(); e.currentTarget.reset(); alert('You’re on the list. See you soon.'); }}><label className="sr-only" htmlFor="email">Email address</label><input id="email" type="email" placeholder="YOUR EMAIL ADDRESS" required /><button type="submit">JOIN US ↗</button></form></section>
    <footer className="store-footer"><a className="store-wordmark" href="#top">FORME<span>®</span></a><span>MADE FOR THE LONG WAY.</span><div><a href="#story">INSTAGRAM ↗</a><a href="#story">CONTACT ↗</a><a href="#top">© 2025</a></div></footer>
    {selected && <div className="product-overlay" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) setSelected(null); }}><section className="product-panel" role="dialog" aria-modal="true" aria-label={selected.name}><button className="panel-close" onClick={() => setSelected(null)} aria-label="Close product">×</button><div className="product-photo" style={{ backgroundColor: selected.tone }}><img src={photo(selected.image, 1200)} alt={selected.name} /></div><div className="product-details"><p className="section-kicker">FORME / {selected.category}</p><h2>{selected.name}</h2><span className="product-price">${selected.price}.00</span><p className="product-note">{selected.note} Cut from substantial, responsibly sourced fabric. Finished with care in Portugal.</p><div className="size-label"><span>SELECT SIZE</span><button onClick={() => setGuideOpen(true)}>SIZE GUIDE ↗</button></div><div className="size-options">{sizes.map((s) => <button key={s} aria-pressed={size === s} onClick={() => setSize(s)} className={size === s ? 'size-active' : ''}>{s}</button>)}</div><button className="add-button" disabled={!size} onClick={addToCart}>ADD TO BAG <span>${selected.price}.00 ↗</span></button><p className="delivery-note">COMPLIMENTARY SHIPPING OVER $250 · EASY RETURNS</p><div className="product-extra"><details><summary>DETAILS & CARE <span>＋</span></summary><p>100% traceable cotton. Made in small batches. Machine wash cold, inside out.</p></details><details><summary>SHIPPING & RETURNS <span>＋</span></summary><p>Free shipping on orders over $250. Returns accepted within 30 days.</p></details></div></div></section></div>}
    {guideOpen && <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setGuideOpen(false); }}><section className="size-modal" role="dialog" aria-modal="true" aria-label="Size guide"><button className="panel-close" onClick={() => setGuideOpen(false)} aria-label="Close size guide">×</button><p className="section-kicker">FIND YOUR FIT</p><h2>Size guide</h2><p>Designed for an easy, relaxed fit. If you prefer a closer fit, we recommend sizing down.</p><table><thead><tr><th>SIZE</th><th>CHEST</th><th>WAIST</th><th>EU</th></tr></thead><tbody>{[['XS','32–34”','26–28”','44'],['S','35–37”','29–31”','46'],['M','38–40”','32–34”','48'],['L','41–43”','35–37”','50'],['XL','44–46”','38–40”','52'],['XXL','47–49”','41–43”','54']].map((row) => <tr key={row[0]}>{row.map((v) => <td key={v}>{v}</td>)}</tr>)}</tbody></table><small>MEASUREMENTS ARE BODY MEASUREMENTS · INCHES</small></section></div>}
    <div className={`cart-scrim ${cartOpen ? 'scrim-visible' : ''}`} onClick={() => setCartOpen(false)} /><aside className={`cart-drawer ${cartOpen ? 'cart-visible' : ''}`} aria-label="Shopping bag" aria-hidden={!cartOpen} inert={!cartOpen}><div className="cart-head"><span>YOUR BAG <b>({cart.length})</b></span><button onClick={() => setCartOpen(false)} aria-label="Close bag">×</button></div>{cart.length === 0 ? <div className="empty-cart"><p>NOTHING HERE, YET.</p><span>Good things take their time.</span><button onClick={() => { setCartOpen(false); document.querySelector('#collection')?.scrollIntoView({ behavior: reduced.current ? 'instant' : 'smooth' }); }}>EXPLORE THE COLLECTION ↗</button></div> : <><div className="cart-items">{cart.map((item, index) => <div className="cart-item" key={`${item.product.name}-${index}`}><img src={photo(item.product.image, 200)} alt="" /><div><b>{item.product.name}</b><small>SIZE {item.size} · COTTON</small><span>${item.product.price}.00</span></div><button onClick={() => setCart((items) => items.filter((_, i) => i !== index))} aria-label={`Remove ${item.product.name}`}>REMOVE</button></div>)}</div><div className="cart-summary"><div><span>SUBTOTAL</span><b>${total}.00</b></div><small>Shipping and taxes calculated at checkout.</small><button onClick={() => alert('Checkout is coming soon.')}>CONTINUE TO CHECKOUT ↗</button></div></>}</aside>
  </main>;
}
