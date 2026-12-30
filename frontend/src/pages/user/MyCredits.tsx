import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import Sidebar from '../../components/Sidebar';
import ApproxTag from '../../components/ApproxTag';
import api from '../../api';

export default function MyCredits() {
    const navigate = useNavigate();
    const [credits, setCredits] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const loadCredits = () => {
        setLoading(true);
        setError(null);
        api.get('/user/credits')
            .then(r => setCredits(r.data.credits || []))
            .catch(err => setError(err.response?.data?.error || 'Failed to load your carbon credits'))
            .finally(() => setLoading(false));
    };

    useEffect(() => {
        loadCredits();
    }, []);

    return (
        <div className="flex">
            <Sidebar role="USER" />
            <div className="ml-[260px] p-8 flex-1">
                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                    <div className="flex items-center justify-between mb-8">
                        <div>
                            <h1 className="text-3xl font-bold gradient-text">My Credits</h1>
                            <p className="text-slate-400 text-sm mt-1">
                                Issued carbon credits linked to your registered plants and claim cycles.
                            </p>
                        </div>
                        <button
                            onClick={() => navigate('/user/plants')}
                            className="btn-secondary !text-xs flex items-center gap-1.5"
                        >
                            <span>🪴</span>
                            <span>View Registered Plants</span>
                        </button>
                    </div>

                    {loading ? <p>Loading...</p> : error ? (
                        <div className="card text-center py-10 border-red-500/30 bg-red-500/5">
                            <p className="text-red-400 text-sm mb-4">⚠️ {error}</p>
                            <button onClick={loadCredits} className="btn-primary">🔄 Retry</button>
                        </div>
                    ) : credits.length === 0 ? (
                        <div className="card text-center py-12">
                            <p className="text-4xl mb-4">🌿</p>
                            <p className="text-slate-400 mb-4">No credits yet. Start by creating your first carbon credit!</p>
                            <button onClick={() => navigate('/user/create-credit')} className="btn-primary">
                                🌱 Create Credit
                            </button>
                        </div>
                    ) : (
                        <div className="grid gap-4">
                            {credits.map((c: any) => (
                                <div key={c.id} className="card flex items-center justify-between">
                                    <div className="flex-1">
                                        <div className="flex items-center gap-3 mb-2">
                                            <h3 className="font-semibold text-emerald-300">{c.plant_name || c.plant_species || 'Unknown'}</h3>
                                            <span className={`status-badge status-${c.status?.toLowerCase()}`}>{c.status}</span>
                                            {c.plant_container_id && (
                                                <button
                                                    onClick={() => navigate('/user/plants')}
                                                    className="px-2 py-0.5 rounded text-[11px] font-mono bg-slate-800 text-emerald-400 border border-slate-700 hover:border-emerald-500/50 transition-colors"
                                                >
                                                    #PLANT-{c.plant_container_id}
                                                </button>
                                            )}
                                        </div>
                                        <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-slate-400">
                                            <span>Species: <strong className="text-slate-300 capitalize">{c.plant_species}</strong></span>
                                            <span>Carbon: <strong className="text-slate-300">~{c.carbon_value} kg</strong><ApproxTag reason="Approximated CO₂e from ML species/health estimate and allometric model." /></span>
                                            <span>Points: <strong className="text-emerald-400">~{c.carbon_points}</strong><ApproxTag reason="1 point ≈ 1 kg approximated CO₂e." /></span>
                                            <span>Price: ₹{c.price}<ApproxTag reason="Simulated fixed rate (₹100/kg CO₂e)." /></span>
                                        </div>
                                    </div>
                                    <div className="text-right">
                                        <p className="text-xs text-slate-500">{new Date(c.created_at).toLocaleDateString()}</p>
                                        <p className="text-xs text-slate-600 mt-1 max-w-[200px] truncate" title={c.blockchain_tx_id}>
                                            TX: {c.blockchain_tx_id}
                                        </p>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </motion.div>
            </div>
        </div>
    );
}
