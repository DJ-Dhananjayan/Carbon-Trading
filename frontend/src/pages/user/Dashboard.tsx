import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, useMotionValue, useSpring, AnimatePresence } from 'framer-motion';
import Sidebar from '../../components/Sidebar';
import CarbonTree from '../../components/CarbonTree';
import ApproxTag from '../../components/ApproxTag';
import api from '../../api';

/* ─── Parallax Card ─── */
function ParallaxCard({ children, className = '', style = {} }: any) {
    const ref = useRef<HTMLDivElement>(null);
    const mx = useMotionValue(0);
    const my = useMotionValue(0);
    const rx = useSpring(my, { stiffness: 200, damping: 30 });
    const ry = useSpring(mx, { stiffness: 200, damping: 30 });

    const handleMove = (e: React.MouseEvent) => {
        if (!ref.current) return;
        const rect = ref.current.getBoundingClientRect();
        const x = (e.clientX - rect.left) / rect.width - 0.5;
        const y = (e.clientY - rect.top) / rect.height - 0.5;
        mx.set(x * 12);
        my.set(-y * 12);
    };

    return (
        <motion.div
            ref={ref}
            onMouseMove={handleMove}
            onMouseLeave={() => { mx.set(0); my.set(0); }}
            style={{ rotateX: rx, rotateY: ry, transformPerspective: 800, ...style }}
            className={className}
        >
            {children}
        </motion.div>
    );
}

/* ─── Stat Card ─── */
function StatCard({ icon, label, value, sub, color, onClick, animate = false, approx = false, approxReason }: any) {
    return (
        <ParallaxCard>
            <motion.div
                onClick={onClick}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                whileHover={{ scale: 1.03 }}
                className="rounded-2xl p-5 relative overflow-hidden cursor-default"
                style={{
                    background: `linear-gradient(145deg, ${color}12, ${color}06)`,
                    border: `1px solid ${color}25`,
                    cursor: onClick ? 'pointer' : 'default',
                }}
            >
                <div className="absolute top-0 right-0 w-24 h-24 rounded-full opacity-[0.06]"
                    style={{ background: `radial-gradient(circle, ${color}, transparent)`, transform: 'translate(30%, -30%)' }} />
                <div className="flex items-start gap-3">
                    <span className="text-2xl">{icon}</span>
                    <div className="flex-1 min-w-0">
                        <p className="text-xs text-slate-500 uppercase tracking-wider mb-1 flex items-center">
                            {label}
                            {approx && <ApproxTag reason={approxReason} />}
                        </p>
                        <p className="text-2xl font-black truncate" style={{ color }}>
                            {animate ? (
                                <motion.span
                                    initial={{ opacity: 0 }}
                                    animate={{ opacity: 1 }}
                                    transition={{ duration: 0.6 }}
                                >
                                    {value}
                                </motion.span>
                            ) : value}
                        </p>
                        {sub && <p className="text-[11px] text-slate-600 mt-1 truncate">{sub}</p>}
                    </div>
                </div>
            </motion.div>
        </ParallaxCard>
    );
}

/* ─── Carbon Flow Diagram ─── */
function CarbonFlowBar({ obsSummary, plantsSummary }: any) {
    const steps = [
        { icon: '🌿', label: 'Plant', val: `${plantsSummary.total_plants} registered` },
        { icon: '📸', label: 'Observe', val: `${obsSummary.today_completed}/${plantsSummary.total_plants} today` },
        { icon: '🔬', label: 'Analyse', val: 'ML + allometric' },
        { icon: '⛓️', label: 'Mint', val: 'Simulated ledger' },
        { icon: '💰', label: 'Earn', val: '₹100/kg CO₂' },
    ];

    return (
        <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.2 }}
            className="rounded-2xl p-5 mb-6 relative overflow-hidden"
            style={{ background: 'linear-gradient(135deg, rgba(16,185,129,0.06), rgba(6,78,59,0.1))', border: '1px solid rgba(16,185,129,0.12)' }}
        >
            <div className="absolute inset-0 opacity-[0.03]"
                style={{ backgroundImage: 'radial-gradient(rgba(52,211,153,0.8) 1px, transparent 1px)', backgroundSize: '20px 20px' }} />
            <div className="flex items-center justify-between gap-2 flex-wrap relative">
                {steps.map((s, i) => (
                    <div key={i} className="flex items-center gap-2">
                        <motion.div
                            whileHover={{ scale: 1.1, y: -3 }}
                            className="flex flex-col items-center text-center min-w-[72px]"
                        >
                            <div className="w-10 h-10 rounded-xl flex items-center justify-center text-xl mb-1"
                                style={{ background: 'rgba(16,185,129,0.12)', border: '1px solid rgba(16,185,129,0.2)' }}>
                                {s.icon}
                            </div>
                            <span className="text-[10px] font-bold text-emerald-300 uppercase tracking-wider">{s.label}</span>
                            <span className="text-[9px] text-slate-500 mt-0.5">{s.val}</span>
                        </motion.div>
                        {i < steps.length - 1 && (
                            <motion.div
                                animate={{ opacity: [0.3, 1, 0.3] }}
                                transition={{ repeat: Infinity, duration: 1.5, delay: i * 0.2 }}
                                className="text-emerald-600 text-lg font-bold hidden sm:block"
                            >
                                →
                            </motion.div>
                        )}
                    </div>
                ))}
            </div>
        </motion.div>
    );
}

/* ─── Credit Row ─── */
function CreditRow({ c }: { c: any }) {
    const statusColors: Record<string, string> = {
        LISTED: '#10b981', SOLD: '#60a5fa', PENDING: '#facc15', EXPIRED: '#ef4444', ACTIVE: '#34d399',
    };
    const color = statusColors[c.status?.toUpperCase()] || '#94a3b8';

    return (
        <motion.tr
            initial={{ opacity: 0, x: -10 }}
            animate={{ opacity: 1, x: 0 }}
            whileHover={{ backgroundColor: 'rgba(16,185,129,0.04)' }}
        >
            <td className="font-medium text-white">{c.plant_name || c.plant_species}</td>
            <td>
                <div className="flex items-center gap-2">
                    <div className="w-16 h-1.5 rounded-full bg-slate-800 overflow-hidden">
                        <div className="h-full rounded-full bg-emerald-500"
                            style={{ width: `${Math.min(c.plant_health || 0, 100)}%` }} />
                    </div>
                    <span className="text-xs text-slate-400">{c.plant_health || '—'}%<ApproxTag reason="Approximated health score from simulated ML model." /></span>
                </div>
            </td>
            <td className="font-mono text-emerald-400 text-sm">~{Number(c.carbon_value || 0).toFixed(3)} kg<ApproxTag reason="Approximated CO₂e from allometric model." /></td>
            <td>
                <span className="text-xs font-bold px-2.5 py-1 rounded-full" style={{ background: `${color}20`, color }}>
                    {c.status}
                </span>
            </td>
            <td className="text-xs text-slate-500">{c.expires_at ? new Date(c.expires_at).toLocaleDateString() : '—'}</td>
        </motion.tr>
    );
}

/* ─── Main Component ─── */
export default function UserDashboard() {
    const navigate = useNavigate();
    const [data, setData] = useState<any>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const loadDashboard = () => {
        setLoading(true);
        setError(null);
        api.get('/user/dashboard')
            .then(r => setData(r.data))
            .catch(err => {
                setError(err.response?.data?.error || err.message || 'Failed to connect to backend server');
            })
            .finally(() => setLoading(false));
    };

    useEffect(() => { loadDashboard(); }, []);

    if (loading) {
        return (
            <div className="flex">
                <Sidebar role="USER" />
                <div className="ml-[260px] p-8 flex-1 flex items-center justify-center min-h-screen">
                    <div className="text-center">
                        <motion.div
                            animate={{ rotate: 360 }}
                            transition={{ repeat: Infinity, duration: 1, ease: 'linear' }}
                            className="w-14 h-14 rounded-full border-4 border-emerald-900 border-t-emerald-400 mx-auto mb-4"
                        />
                        <motion.p
                            animate={{ opacity: [0.5, 1, 0.5] }}
                            transition={{ repeat: Infinity, duration: 2 }}
                            className="text-slate-400"
                        >
                            Loading green telemetry...
                        </motion.p>
                    </div>
                </div>
            </div>
        );
    }

    if (error) {
        return (
            <div className="flex">
                <Sidebar role="USER" />
                <div className="ml-[260px] p-8 flex-1 flex items-center justify-center min-h-screen">
                    <div className="text-center rounded-3xl p-10 max-w-md"
                        style={{ background: 'rgba(239,68,68,0.05)', border: '1px solid rgba(239,68,68,0.2)' }}>
                        <div className="text-5xl mb-4">⚠️</div>
                        <h2 className="text-xl font-bold text-white mb-2">Dashboard Unavailable</h2>
                        <p className="text-slate-400 text-sm mb-6">{error}</p>
                        <button onClick={loadDashboard} className="btn-primary">🔄 Retry Connection</button>
                    </div>
                </div>
            </div>
        );
    }

    const carbonPoints = Number(data?.wallet?.carbon_points) || 0;
    const walletBalance = Number(data?.wallet?.balance) || 0;
    const plantsSummary = data?.plants_summary || { total_plants: 0, eligible_now: 0, locked_plants: 0 };
    const obsSummary = data?.daily_observations_summary || {
        today_completed: 0, plants_awaiting: 0, total_observations: 0,
        total_standing_co2e_stock: 0, total_daily_sequestration_rate: 0,
    };
    const devicesSummary = data?.devices_summary || { total_devices: 0, active_devices: 0 };
    const totalCredits = data?.total_credits || 0;

    return (
        <div className="flex">
            <Sidebar role="USER" />
            <div className="ml-[260px] flex-1 min-h-screen" style={{ background: 'linear-gradient(170deg, #060b12 0%, #071410 50%, #060b12 100%)' }}>
                <div className="p-8">
                    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>

                        {/* Header */}
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
                            <div>
                                <h1 className="text-3xl font-black text-white" style={{ letterSpacing: '-0.02em' }}>
                                    Carbon <span style={{
                                        background: 'linear-gradient(135deg,#10b981,#34d399)',
                                        WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent',
                                    }}>Dashboard</span>
                                </h1>
                                <p className="text-slate-500 text-sm mt-1">Simulated telemetry • Approximated CO₂e estimates • Demo ledger</p>
                            </div>
                            <div className="flex items-center gap-3">
                                <motion.button
                                    whileHover={{ scale: 1.05, boxShadow: '0 4px 20px rgba(16,185,129,0.4)' }}
                                    whileTap={{ scale: 0.97 }}
                                    onClick={() => navigate('/user/create-credit')}
                                    className="px-4 py-2 rounded-xl text-sm font-bold text-white flex items-center gap-2"
                                    style={{ background: 'linear-gradient(135deg,#059669,#10b981)', border: 'none', cursor: 'pointer' }}
                                >
                                    <span>🌱</span> Mint Credit
                                </motion.button>
                                <motion.button
                                    whileHover={{ scale: 1.05 }}
                                    whileTap={{ scale: 0.97 }}
                                    onClick={() => navigate('/user/plants')}
                                    className="px-4 py-2 rounded-xl text-sm font-bold text-emerald-300 flex items-center gap-2"
                                    style={{ background: 'rgba(16,185,129,0.1)', border: '1px solid rgba(16,185,129,0.25)', cursor: 'pointer' }}
                                >
                                    <span>🪴</span> Plants ({plantsSummary.total_plants})
                                </motion.button>
                            </div>
                        </div>

                        {/* Carbon Flow Bar */}
                        <CarbonFlowBar obsSummary={obsSummary} plantsSummary={plantsSummary} />

                        {/* Stat Cards */}
                        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
                            <StatCard icon="🏅" label="Carbon Credits" value={totalCredits}
                                color="#10b981" sub="Simulated in-memory ledger" animate />
                            <StatCard icon="💰" label="Wallet Balance" value={`₹${walletBalance.toFixed(2)}`}
                                color="#f59e0b" sub="Simulated fiat balance" onClick={() => navigate('/user/wallet')} animate />
                            <StatCard icon="⚡" label="Carbon Points" value={`~${carbonPoints.toFixed(2)}`}
                                color="#34d399" sub="1 kg CO₂ ≈ 1 unit = ₹100" animate approx approxReason="Approximated carbon points from simulated ML & allometric estimates." />
                            <StatCard icon="🪴" label="Registered Plants"
                                value={plantsSummary.total_plants}
                                color="#6ee7b7"
                                sub={plantsSummary.eligible_now > 0 ? `✨ ${plantsSummary.eligible_now} eligible to claim!` : '🔒 365-day cycle active'}
                                onClick={() => navigate('/user/plants')}
                                animate />
                        </div>

                        {/* Secondary stats */}
                        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
                            {[
                                { icon: '📸', label: "Today's Logs", val: `${obsSummary.today_completed} / ${plantsSummary.total_plants}`, color: '#60a5fa', approx: false },
                                { icon: '🌲', label: 'CO₂e Stock (Biomass)', val: `~${Number(obsSummary.total_standing_co2e_stock || 0).toFixed(2)} kg`, color: '#34d399', approx: true },
                                { icon: '↗️', label: 'Daily Sequestration', val: `~+${Number(obsSummary.total_daily_sequestration_rate || 0).toFixed(3)} kg/day`, color: '#10b981', approx: true },
                                { icon: '📡', label: 'IoT Cameras', val: `${devicesSummary.total_devices} (${devicesSummary.active_devices} active)`, color: '#a78bfa', approx: false },
                            ].map((s, i) => (
                                <motion.div
                                    key={i}
                                    initial={{ opacity: 0, y: 12 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    transition={{ delay: 0.1 + i * 0.05 }}
                                    className="rounded-xl p-4"
                                    style={{ background: `${s.color}09`, border: `1px solid ${s.color}20` }}
                                >
                                    <div className="text-lg mb-1">{s.icon}</div>
                                    <p className="text-xs text-slate-500 uppercase tracking-wider flex items-center">
                                        {s.label}
                                        {s.approx && <ApproxTag reason="Approximated biological carbon estimate (simulated ML + allometric lookup)." />}
                                    </p>
                                    <p className="text-base font-bold mt-1" style={{ color: s.color }}>{s.val}</p>
                                </motion.div>
                            ))}
                        </div>

                        {/* Quick Nav */}
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
                            {[
                                { icon: '🪴', label: 'Register Plant', sub: 'Containers & QR', path: '/user/plants', color: '#10b981' },
                                { icon: '📸', label: 'Daily Log', sub: 'Health & telemetry', path: '/user/plants', color: '#34d399' },
                                { icon: '🌱', label: 'Claim Credit', sub: '365-day cycle', path: '/user/create-credit', color: '#6ee7b7' },
                                { icon: '💰', label: 'My Wallet', sub: 'Earnings & payouts', path: '/user/wallet', color: '#f59e0b' },
                            ].map((n, i) => (
                                <motion.button
                                    key={i}
                                    onClick={() => navigate(n.path)}
                                    initial={{ opacity: 0, scale: 0.95 }}
                                    animate={{ opacity: 1, scale: 1 }}
                                    transition={{ delay: 0.15 + i * 0.05 }}
                                    whileHover={{ scale: 1.05, y: -3 }}
                                    whileTap={{ scale: 0.97 }}
                                    className="rounded-xl p-4 text-left flex items-center gap-3 group"
                                    style={{
                                        background: `${n.color}09`,
                                        border: `1px solid ${n.color}20`,
                                        cursor: 'pointer',
                                    }}
                                >
                                    <span className="text-2xl group-hover:scale-110 transition-transform">{n.icon}</span>
                                    <div>
                                        <p className="text-sm font-bold text-white">{n.label}</p>
                                        <p className="text-[11px] text-slate-500">{n.sub}</p>
                                    </div>
                                </motion.button>
                            ))}
                        </div>

                        {/* 3D Tree Visualization */}
                        <motion.div
                            initial={{ opacity: 0, scale: 0.96 }}
                            animate={{ opacity: 1, scale: 1 }}
                            transition={{ delay: 0.3 }}
                            className="mb-6 rounded-3xl overflow-hidden relative"
                            style={{ height: '400px', background: 'linear-gradient(to bottom, #0f1f18, #0a0f12)' }}
                        >
                            <div className="absolute top-4 left-6 z-10">
                                <span className="text-xs font-bold text-emerald-400 uppercase tracking-widest">
                                    🌳 Carbon Ecosystem Visualizer
                                </span>
                                <p className="text-[10px] text-slate-600 mt-0.5">Responds to cumulative carbon points</p>
                            </div>
                            <CarbonTree carbonPoints={carbonPoints} />
                        </motion.div>

                        {/* Recent Credits */}
                        <motion.div
                            initial={{ opacity: 0, y: 20 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: 0.35 }}
                            className="rounded-2xl overflow-hidden"
                            style={{ background: 'rgba(16,185,129,0.04)', border: '1px solid rgba(16,185,129,0.1)' }}
                        >
                            <div className="flex items-center justify-between p-5 border-b border-emerald-900/30">
                                <div>
                                    <h2 className="text-base font-bold text-white">Recent Carbon Credits</h2>
                                    <p className="text-xs text-slate-600 mt-0.5">⏰ Credits expire 24h after creation — observe daily</p>
                                </div>
                                <button
                                    onClick={() => navigate('/user/credits')}
                                    className="text-xs text-emerald-400 hover:text-emerald-300 font-medium"
                                >
                                    View All →
                                </button>
                            </div>

                            {data?.recent_credits?.length > 0 ? (
                                <div className="overflow-x-auto">
                                    <table className="w-full">
                                        <thead>
                                            <tr>
                                                <th className="text-left p-4 text-xs font-bold text-emerald-400 uppercase tracking-wider">Plant</th>
                                                <th className="text-left p-4 text-xs font-bold text-emerald-400 uppercase tracking-wider">Health</th>
                                                <th className="text-left p-4 text-xs font-bold text-emerald-400 uppercase tracking-wider">Carbon Value</th>
                                                <th className="text-left p-4 text-xs font-bold text-emerald-400 uppercase tracking-wider">Status</th>
                                                <th className="text-left p-4 text-xs font-bold text-emerald-400 uppercase tracking-wider">Expires</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {data.recent_credits.map((c: any) => <CreditRow key={c.id} c={c} />)}
                                        </tbody>
                                    </table>
                                </div>
                            ) : (
                                <div className="text-center py-14">
                                    <motion.div
                                        animate={{ y: [0, -8, 0] }}
                                        transition={{ repeat: Infinity, duration: 3, ease: 'easeInOut' }}
                                        className="text-5xl mb-4"
                                    >
                                        🌱
                                    </motion.div>
                                    <h3 className="text-base font-bold text-white mb-2">No Carbon Credits Yet</h3>
                                    <p className="text-slate-500 text-sm max-w-xs mx-auto mb-5">
                                        Register a plant and upload a photo to get your first ML-verified carbon credit.
                                    </p>
                                    <motion.button
                                        whileHover={{ scale: 1.05, boxShadow: '0 4px 20px rgba(16,185,129,0.35)' }}
                                        whileTap={{ scale: 0.97 }}
                                        onClick={() => navigate('/user/create-credit')}
                                        className="px-6 py-2.5 rounded-xl text-sm font-bold text-white inline-flex items-center gap-2"
                                        style={{ background: 'linear-gradient(135deg,#059669,#10b981)', border: 'none', cursor: 'pointer' }}
                                    >
                                        ✨ Create Carbon Credit
                                    </motion.button>
                                </div>
                            )}
                        </motion.div>

                        {/* Carbon value vs money explainer */}
                        <motion.div
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            transition={{ delay: 0.5 }}
                            className="mt-5 rounded-2xl p-5"
                            style={{ background: 'rgba(251,191,36,0.04)', border: '1px solid rgba(251,191,36,0.12)' }}
                        >
                            <h3 className="text-xs font-bold text-amber-400 uppercase tracking-widest mb-3">
                                💎 How Carbon Value Becomes Wallet Money
                            </h3>
                            <div className="flex items-center gap-3 flex-wrap text-xs text-slate-500">
                                {[
                                    '🌿 Daily CO₂ sequestration (biological telemetry)',
                                    '→ 📊 Annual carbon stock (365-day claim cycle)',
                                    '→ 🏅 Carbon credits minted on ledger',
                                    '→ 🏭 Sold to industry via marketplace',
                                    '→ 💰 Wallet balance (simulated fiat)',
                                ].map((s, i) => (
                                    <span key={i} className={s.startsWith('→') ? 'text-amber-600' : ''}>{s}</span>
                                ))}
                            </div>
                        </motion.div>

                    </motion.div>
                </div>
            </div>
        </div>
    );
}
