import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion, useScroll, useTransform, AnimatePresence } from 'framer-motion';

/* ─── Particle Canvas ─── */
function ParticleField({ count = 60 }: { count?: number }) {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d')!;
        let raf: number;
        let W = canvas.width = window.innerWidth;
        let H = canvas.height = window.innerHeight;

        interface Particle { x: number; y: number; r: number; vx: number; vy: number; alpha: number; }
        const particles: Particle[] = Array.from({ length: count }, () => ({
            x: Math.random() * W, y: Math.random() * H,
            r: Math.random() * 2 + 0.5,
            vx: (Math.random() - 0.5) * 0.3, vy: -Math.random() * 0.4 - 0.1,
            alpha: Math.random() * 0.6 + 0.2,
        }));

        const draw = () => {
            ctx.clearRect(0, 0, W, H);
            particles.forEach(p => {
                ctx.beginPath();
                ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
                ctx.fillStyle = `rgba(52,211,153,${p.alpha})`;
                ctx.fill();
                p.x += p.vx; p.y += p.vy;
                if (p.y < -10) { p.y = H + 10; p.x = Math.random() * W; }
                if (p.x < 0) p.x = W; if (p.x > W) p.x = 0;
            });
            raf = requestAnimationFrame(draw);
        };
        draw();

        const onResize = () => {
            W = canvas.width = window.innerWidth;
            H = canvas.height = window.innerHeight;
        };
        window.addEventListener('resize', onResize);
        return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', onResize); };
    }, [count]);

    return <canvas ref={canvasRef} className="fixed inset-0 pointer-events-none" style={{ zIndex: 1 }} />;
}

/* ─── Floating 3D Leaf ─── */
function FloatingLeaf({ delay = 0, x = 50, size = 40 }: { delay?: number; x?: number; size?: number }) {
    return (
        <motion.div
            className="absolute pointer-events-none select-none"
            style={{ left: `${x}%`, top: '-60px', fontSize: size, filter: 'drop-shadow(0 4px 12px rgba(52,211,153,0.4))' }}
            animate={{ y: ['0vh', '110vh'], rotate: [0, 360], x: [0, Math.sin(delay) * 80] }}
            transition={{ duration: 12 + delay * 3, delay, repeat: Infinity, ease: 'linear' }}
        >
            🌿
        </motion.div>
    );
}

/* ─── Section: Hero ─── */
function HeroSection({ scrollY }: { scrollY: any }) {
    const y = useTransform(scrollY, [0, 600], [0, -180]);
    const opacity = useTransform(scrollY, [0, 500], [1, 0]);
    const scale = useTransform(scrollY, [0, 400], [1, 0.92]);

    return (
        <motion.section
            style={{ y, opacity, scale }}
            className="relative min-h-screen flex items-center justify-center px-8 text-center"
        >
            <div className="max-w-4xl mx-auto z-10 relative">
                <motion.div
                    initial={{ opacity: 0, y: 40 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 1, ease: [0.16, 1, 0.3, 1] }}
                >
                    <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full mb-8 text-sm font-medium text-emerald-300"
                        style={{ background: 'rgba(16,185,129,0.1)', border: '1px solid rgba(16,185,129,0.25)' }}>
                        <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse inline-block" />
                        Blockchain-Verified Carbon Credits
                    </div>

                    <h1 className="font-black leading-none mb-6" style={{
                        fontSize: 'clamp(3rem,8vw,7rem)',
                        letterSpacing: '-0.03em',
                        lineHeight: 0.95,
                    }}>
                        <span style={{
                            background: 'linear-gradient(135deg, #10b981 0%, #34d399 40%, #6ee7b7 70%, #a7f3d0 100%)',
                            WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent',
                        }}>Trade Carbon.</span>
                        <br />
                        <span className="text-slate-100">Save Earth.</span>
                    </h1>

                    <p className="text-xl text-slate-400 max-w-2xl mx-auto leading-relaxed mb-10">
                        GREEN COINS connects plant owners, industries, and governments in a transparent
                        carbon credit ecosystem powered by ML analysis and distributed ledger technology.
                    </p>

                    <div className="flex gap-4 justify-center flex-wrap">
                        <Link to="/register" className="no-underline">
                            <motion.button
                                whileHover={{ scale: 1.04, boxShadow: '0 0 40px rgba(16,185,129,0.5)' }}
                                whileTap={{ scale: 0.97 }}
                                className="px-10 py-4 rounded-2xl font-bold text-lg text-white"
                                style={{ background: 'linear-gradient(135deg,#059669,#10b981)', border: 'none', cursor: 'pointer' }}
                            >
                                Start Trading →
                            </motion.button>
                        </Link>
                        <Link to="/login" className="no-underline">
                            <motion.button
                                whileHover={{ scale: 1.04 }}
                                whileTap={{ scale: 0.97 }}
                                className="px-10 py-4 rounded-2xl font-bold text-lg text-emerald-300"
                                style={{ background: 'rgba(16,185,129,0.08)', border: '1px solid rgba(16,185,129,0.3)', cursor: 'pointer' }}
                            >
                                Sign In
                            </motion.button>
                        </Link>
                    </div>
                </motion.div>

                {/* Animated stats */}
                <motion.div
                    className="flex justify-center gap-12 mt-20 flex-wrap"
                    initial={{ opacity: 0, y: 30 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.6, duration: 0.8 }}
                >
                    {[
                        { val: '20M+', label: 'Kg CO₂ Tracked', icon: '🌍' },
                        { val: '500+', label: 'Credits Traded', icon: '🔗' },
                        { val: '56', label: 'Species Recognized', icon: '🌱' },
                        { val: '₹100', label: 'Per Kg CO₂ Unit', icon: '💎' },
                    ].map((s, i) => (
                        <motion.div key={i}
                            whileHover={{ y: -4 }}
                            className="text-center"
                            transition={{ delay: i * 0.1 }}
                        >
                            <span className="text-2xl block mb-1">{s.icon}</span>
                            <p className="text-3xl font-black text-emerald-400">{s.val}</p>
                            <p className="text-xs text-slate-500 mt-1 uppercase tracking-wider">{s.label}</p>
                        </motion.div>
                    ))}
                </motion.div>
            </div>

            {/* Bottom scroll hint */}
            <motion.div
                className="absolute bottom-8 left-1/2 -translate-x-1/2 flex flex-col items-center gap-2"
                animate={{ y: [0, 8, 0] }}
                transition={{ repeat: Infinity, duration: 2, ease: 'easeInOut' }}
            >
                <p className="text-xs text-slate-600 uppercase tracking-widest">Scroll to explore</p>
                <div className="w-6 h-10 rounded-full border border-slate-700 flex items-start justify-center pt-2">
                    <motion.div className="w-1.5 h-2 rounded-full bg-emerald-400"
                        animate={{ y: [0, 12, 0] }}
                        transition={{ repeat: Infinity, duration: 2, ease: 'easeInOut' }} />
                </div>
            </motion.div>
        </motion.section>
    );
}

/* ─── Section: How It Works ─── */
const steps = [
    {
        icon: '🌿', number: '01', title: 'Plant & Register',
        desc: 'Upload your plant photo. Our ML pipeline (YOLOv8 + SVM + RandomForest) identifies species, calculates health, and estimates carbon sequestration using FAO/IPCC allometric models.',
        color: '#10b981', glow: 'rgba(16,185,129,0.25)',
    },
    {
        icon: '🔬', number: '02', title: 'ML Analysis',
        desc: 'Daily observations track plant health over a 365-day biological cycle. Each observation updates biomass, carbon stock (kg CO₂e), and sequestration rate in real time.',
        color: '#34d399', glow: 'rgba(52,211,153,0.25)',
    },
    {
        icon: '🏅', number: '03', title: 'Carbon Credits',
        desc: 'At the end of the annual cycle, verified carbon credits are minted and recorded on the distributed ledger. Each credit represents a measurable, auditable tonne of CO₂ offset.',
        color: '#6ee7b7', glow: 'rgba(110,231,183,0.25)',
    },
    {
        icon: '🏭', number: '04', title: 'Industry Trading',
        desc: 'Industries browse verified credits on the marketplace, purchase to offset emissions obligations, and receive blockchain-verified ownership records.',
        color: '#a3e635', glow: 'rgba(163,230,53,0.25)',
    },
    {
        icon: '🏛️', number: '05', title: 'Government Oversight',
        desc: 'Real-time government dashboard monitors all registrations, credits, transactions, and audit trails. Full transparency with immutable ledger records.',
        color: '#a855f7', glow: 'rgba(168,85,247,0.25)',
    },
];

/* ─── Section: Lifecycle ─── */
function LifecycleSection() {
    return (
        <section className="py-32 px-8 max-w-7xl mx-auto relative z-10">
            <motion.div
                initial={{ opacity: 0, y: 40 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ duration: 0.8 }}
                className="text-center mb-20"
            >
                <span className="text-xs uppercase tracking-widest text-emerald-500 font-bold block mb-4">The Complete Lifecycle</span>
                <h2 className="text-5xl font-black text-white mb-4" style={{ letterSpacing: '-0.02em' }}>
                    From Leaf to Ledger
                </h2>
                <p className="text-slate-400 text-lg max-w-xl mx-auto">
                    A scientifically rigorous pipeline that converts plant observations into tradeable carbon assets.
                </p>
            </motion.div>

            <div className="relative">
                {/* Connecting line */}
                <div className="absolute left-1/2 top-0 bottom-0 w-px bg-gradient-to-b from-transparent via-emerald-500/30 to-transparent hidden lg:block" />

                <div className="flex flex-col gap-16">
                    {steps.map((step, i) => (
                        <motion.div
                            key={i}
                            initial={{ opacity: 0, x: i % 2 === 0 ? -60 : 60 }}
                            whileInView={{ opacity: 1, x: 0 }}
                            viewport={{ once: true, margin: '-100px' }}
                            transition={{ duration: 0.7, delay: 0.1 }}
                            className={`flex items-center gap-12 ${i % 2 === 1 ? 'lg:flex-row-reverse' : 'lg:flex-row'} flex-col`}
                        >
                            <div className="flex-1">
                                <motion.div
                                    whileHover={{ scale: 1.03, y: -4 }}
                                    className="rounded-3xl p-8 relative overflow-hidden"
                                    style={{
                                        background: `linear-gradient(135deg, ${step.glow}, rgba(10,15,26,0.9))`,
                                        border: `1px solid ${step.color}30`,
                                    }}
                                >
                                    <div className="absolute inset-0 opacity-5"
                                        style={{ background: `radial-gradient(circle at 70% 30%, ${step.color}, transparent)` }} />
                                    <div className="text-6xl mb-4">{step.icon}</div>
                                    <div className="text-xs font-bold uppercase tracking-widest mb-2" style={{ color: step.color }}>
                                        Step {step.number}
                                    </div>
                                    <h3 className="text-2xl font-bold text-white mb-3">{step.title}</h3>
                                    <p className="text-slate-400 leading-relaxed">{step.desc}</p>
                                </motion.div>
                            </div>

                            {/* Center dot */}
                            <div className="hidden lg:flex items-center justify-center w-16 h-16 rounded-full flex-shrink-0"
                                style={{ background: `radial-gradient(circle, ${step.color}40, transparent)`, border: `2px solid ${step.color}60` }}>
                                <span className="text-2xl">{step.icon}</span>
                            </div>

                            <div className="flex-1 hidden lg:block" />
                        </motion.div>
                    ))}
                </div>
            </div>
        </section>
    );
}

/* ─── Section: Roles ─── */
const roles = [
    {
        icon: '🌱', title: 'Plant Owners', subtitle: 'Earn from Nature',
        features: ['Register plants with AI species ID', '365-day annual claim cycles', 'Daily health monitoring', 'Carbon credit generation', 'Marketplace listing & earnings'],
        color: '#10b981', gradient: 'from-emerald-900/40 to-emerald-950/20',
        link: '/register',
    },
    {
        icon: '🏭', title: 'Industries', subtitle: 'Offset Emissions',
        features: ['Upload pollution CSV reports', 'Browse verified credits', 'Purchase to meet ESG targets', 'Blockchain ownership records', 'Emission offset dashboard'],
        color: '#3b82f6', gradient: 'from-blue-900/40 to-blue-950/20',
        link: '/register',
    },
    {
        icon: '🏛️', title: 'Government', subtitle: 'Oversee & Audit',
        features: ['Full platform transparency', 'User & credit monitoring', 'Transaction audit trails', 'Verification management', 'Real-time system metrics'],
        color: '#a855f7', gradient: 'from-purple-900/40 to-purple-950/20',
        link: '/login',
    },
];

function RolesSection() {
    return (
        <section className="py-32 px-8 max-w-7xl mx-auto relative z-10">
            <motion.div
                initial={{ opacity: 0, y: 40 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ duration: 0.8 }}
                className="text-center mb-20"
            >
                <span className="text-xs uppercase tracking-widest text-emerald-500 font-bold block mb-4">Three Portals</span>
                <h2 className="text-5xl font-black text-white mb-4" style={{ letterSpacing: '-0.02em' }}>
                    One Ecosystem
                </h2>
            </motion.div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
                {roles.map((role, i) => (
                    <motion.div
                        key={i}
                        initial={{ opacity: 0, y: 50 }}
                        whileInView={{ opacity: 1, y: 0 }}
                        viewport={{ once: true }}
                        transition={{ duration: 0.6, delay: i * 0.15 }}
                        whileHover={{ y: -8, scale: 1.02 }}
                        className={`rounded-3xl p-8 relative overflow-hidden bg-gradient-to-b ${role.gradient}`}
                        style={{ border: `1px solid ${role.color}25` }}
                    >
                        <div className="absolute inset-0 opacity-5"
                            style={{ background: `radial-gradient(circle at 50% 0%, ${role.color}, transparent 70%)` }} />

                        <div className="text-5xl mb-4">{role.icon}</div>
                        <h3 className="text-2xl font-black text-white mb-1">{role.title}</h3>
                        <p className="text-sm mb-6" style={{ color: role.color }}>{role.subtitle}</p>

                        <ul className="space-y-3 mb-8">
                            {role.features.map((f, j) => (
                                <li key={j} className="flex items-center gap-3 text-slate-400 text-sm">
                                    <span className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ background: role.color }} />
                                    {f}
                                </li>
                            ))}
                        </ul>

                        <Link to={role.link} className="no-underline block">
                            <motion.button
                                whileHover={{ boxShadow: `0 8px 30px ${role.color}40` }}
                                whileTap={{ scale: 0.97 }}
                                className="w-full py-3 rounded-xl font-bold text-sm text-white"
                                style={{ background: `linear-gradient(135deg, ${role.color}dd, ${role.color})`, border: 'none', cursor: 'pointer' }}
                            >
                                Get Started →
                            </motion.button>
                        </Link>
                    </motion.div>
                ))}
            </div>
        </section>
    );
}

/* ─── Section: Tech Stack ─── */
function TechSection() {
    const tech = [
        { icon: '🤖', label: 'YOLOv8 + SVM', desc: 'Species ID' },
        { icon: '🌲', label: 'RandomForest', desc: 'Health Score' },
        { icon: '⛓️', label: 'Distributed Ledger', desc: 'Immutable Audit' },
        { icon: '🛡️', label: 'JWT + bcrypt', desc: 'Secure Auth' },
        { icon: '📊', label: 'FAO/IPCC Models', desc: 'CO₂ Estimation' },
        { icon: '🗄️', label: 'PostgreSQL', desc: 'Data Integrity' },
    ];

    return (
        <section className="py-24 px-8 max-w-7xl mx-auto relative z-10">
            <motion.div
                initial={{ opacity: 0, y: 30 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                className="rounded-3xl p-12 relative overflow-hidden text-center"
                style={{ background: 'linear-gradient(135deg, rgba(16,185,129,0.06), rgba(6,78,59,0.1))', border: '1px solid rgba(16,185,129,0.12)' }}
            >
                <div className="absolute inset-0 opacity-20"
                    style={{ backgroundImage: 'radial-gradient(rgba(52,211,153,0.3) 1px, transparent 1px)', backgroundSize: '30px 30px' }} />

                <span className="text-xs uppercase tracking-widest text-emerald-500 font-bold block mb-4 relative">Built With Science</span>
                <h2 className="text-4xl font-black text-white mb-12 relative" style={{ letterSpacing: '-0.02em' }}>
                    Production-Grade Technology
                </h2>

                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-6 relative">
                    {tech.map((t, i) => (
                        <motion.div
                            key={i}
                            initial={{ opacity: 0, scale: 0.8 }}
                            whileInView={{ opacity: 1, scale: 1 }}
                            viewport={{ once: true }}
                            transition={{ delay: i * 0.07 }}
                            whileHover={{ y: -6, scale: 1.08 }}
                            className="rounded-2xl p-4 text-center"
                            style={{ background: 'rgba(16,185,129,0.08)', border: '1px solid rgba(16,185,129,0.15)' }}
                        >
                            <span className="text-3xl block mb-2">{t.icon}</span>
                            <p className="text-xs font-bold text-emerald-300">{t.label}</p>
                            <p className="text-xs text-slate-600 mt-1">{t.desc}</p>
                        </motion.div>
                    ))}
                </div>
            </motion.div>
        </section>
    );
}

/* ─── Section: CTA ─── */
function CTASection() {
    return (
        <section className="py-32 px-8 max-w-4xl mx-auto text-center relative z-10">
            <motion.div
                initial={{ opacity: 0, y: 40 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ duration: 0.8 }}
            >
                <div className="text-8xl mb-8 filter drop-shadow-[0_0_30px_rgba(52,211,153,0.6)]">🌍</div>
                <h2 className="text-6xl font-black text-white mb-6" style={{ letterSpacing: '-0.03em' }}>
                    The Planet <span style={{
                        background: 'linear-gradient(135deg, #10b981, #34d399)',
                        WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent',
                    }}>Needs You.</span>
                </h2>
                <p className="text-xl text-slate-400 mb-12 max-w-xl mx-auto leading-relaxed">
                    Every plant you register, every credit you trade, and every tonne of CO₂ offset makes a measurable difference.
                </p>
                <div className="flex gap-4 justify-center flex-wrap">
                    <Link to="/register" className="no-underline">
                        <motion.button
                            whileHover={{ scale: 1.05, boxShadow: '0 0 60px rgba(16,185,129,0.5)' }}
                            whileTap={{ scale: 0.97 }}
                            className="px-12 py-5 rounded-2xl font-black text-xl text-white"
                            style={{ background: 'linear-gradient(135deg,#059669,#10b981)', border: 'none', cursor: 'pointer' }}
                        >
                            Join GREEN COINS →
                        </motion.button>
                    </Link>
                </div>
            </motion.div>
        </section>
    );
}

/* ─── Main Page ─── */
export default function HomePage() {
    const containerRef = useRef<HTMLDivElement>(null);
    const { scrollY } = useScroll();
    const [navBg, setNavBg] = useState(false);

    useEffect(() => {
        return scrollY.on('change', (v) => setNavBg(v > 80));
    }, [scrollY]);

    const bgY = useTransform(scrollY, [0, 2000], [0, -300]);

    const leaves = [
        { x: 15, delay: 0, size: 32 }, { x: 35, delay: 3, size: 24 },
        { x: 55, delay: 7, size: 36 }, { x: 75, delay: 1.5, size: 28 },
        { x: 88, delay: 5, size: 20 },
    ];

    return (
        <div ref={containerRef} className="min-h-screen bg-[#060b12] overflow-x-hidden">
            {/* Animated background gradient */}
            <motion.div
                className="fixed inset-0 pointer-events-none"
                style={{ y: bgY, zIndex: 0 }}
            >
                <div className="absolute top-0 left-1/4 w-[600px] h-[600px] rounded-full opacity-[0.06]"
                    style={{ background: 'radial-gradient(circle, #10b981, transparent)', filter: 'blur(80px)' }} />
                <div className="absolute top-1/3 right-1/4 w-[400px] h-[400px] rounded-full opacity-[0.04]"
                    style={{ background: 'radial-gradient(circle, #34d399, transparent)', filter: 'blur(60px)' }} />
                <div className="absolute bottom-1/4 left-1/3 w-[500px] h-[500px] rounded-full opacity-[0.03]"
                    style={{ background: 'radial-gradient(circle, #6ee7b7, transparent)', filter: 'blur(100px)' }} />
            </motion.div>

            {/* Floating leaves */}
            <div className="fixed inset-0 overflow-hidden pointer-events-none" style={{ zIndex: 2 }}>
                {leaves.map((l, i) => <FloatingLeaf key={i} {...l} />)}
            </div>

            <ParticleField count={50} />

            {/* Navbar */}
            <motion.nav
                className="fixed top-0 w-full z-50 px-8 py-4 flex justify-between items-center"
                style={{
                    background: navBg ? 'rgba(6,11,18,0.85)' : 'transparent',
                    backdropFilter: navBg ? 'blur(20px)' : 'none',
                    borderBottom: navBg ? '1px solid rgba(16,185,129,0.1)' : 'none',
                    transition: 'all 0.4s ease',
                }}
            >
                <motion.div
                    whileHover={{ scale: 1.04 }}
                    className="text-2xl font-black"
                    style={{
                        background: 'linear-gradient(135deg,#10b981,#34d399)',
                        WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent',
                    }}
                >
                    🌿 GREEN COINS
                </motion.div>
                <div className="flex gap-3">
                    <Link to="/login" className="no-underline">
                        <motion.button
                            whileHover={{ scale: 1.04 }}
                            className="px-5 py-2 rounded-xl text-sm font-semibold text-emerald-300"
                            style={{ background: 'rgba(16,185,129,0.1)', border: '1px solid rgba(16,185,129,0.25)', cursor: 'pointer' }}
                        >
                            Login
                        </motion.button>
                    </Link>
                    <Link to="/register" className="no-underline">
                        <motion.button
                            whileHover={{ scale: 1.04, boxShadow: '0 4px 20px rgba(16,185,129,0.4)' }}
                            className="px-5 py-2 rounded-xl text-sm font-bold text-white"
                            style={{ background: 'linear-gradient(135deg,#059669,#10b981)', border: 'none', cursor: 'pointer' }}
                        >
                            Register
                        </motion.button>
                    </Link>
                </div>
            </motion.nav>

            {/* Sections */}
            <div className="relative z-10">
                <HeroSection scrollY={scrollY} />
                <LifecycleSection />
                <RolesSection />
                <TechSection />
                <CTASection />
            </div>

            {/* Footer */}
            <footer className="relative z-10 border-t py-10 px-8 text-center" style={{ borderColor: 'rgba(16,185,129,0.1)' }}>
                <p className="text-slate-600 text-sm">
                    © 2024 GREEN COINS — Blockchain Carbon Trading Platform
                    <span className="mx-3 text-emerald-900">•</span>
                    1 kg CO₂ = 1 unit = ₹100
                </p>
            </footer>
        </div>
    );
}
