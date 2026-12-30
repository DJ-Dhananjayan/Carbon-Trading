import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import Sidebar from '../../components/Sidebar';
import ApproxTag from '../../components/ApproxTag';
import api from '../../api';

export default function GovCredits() {
    const [credits, setCredits] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const loadCredits = () => {
        setLoading(true);
        setError(null);
        api.get('/government/credits')
            .then(r => setCredits(r.data.credits || []))
            .catch(err => setError(err.response?.data?.error || 'Failed to load credits'))
            .finally(() => setLoading(false));
    };

    useEffect(() => {
        loadCredits();
    }, []);

    return (
        <div className="flex">
            <Sidebar role="GOVERNMENT" />
            <div className="ml-[260px] p-8 flex-1">
                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                    <h1 className="text-3xl font-bold mb-8" style={{ color: '#a78bfa' }}>All Credits</h1>
                    {loading ? <p>Loading...</p> : error ? (
                        <div className="card text-center py-10 border-red-500/30 bg-red-500/5">
                            <p className="text-red-400 text-sm mb-4">⚠️ {error}</p>
                            <button onClick={loadCredits} className="btn-primary">🔄 Retry</button>
                        </div>
                    ) : (
                        <div className="card overflow-x-auto">
                            <table>
                                <thead><tr><th>ID</th><th>Species</th><th>Carbon</th><th>Price</th><th>Creator</th><th>Owner</th><th>Status</th><th>Blockchain TX</th></tr></thead>
                                <tbody>
                                    {credits.map((c: any) => (
                                        <tr key={c.id}>
                                            <td>{c.id}</td>
                                            <td>{c.plant_species}</td>
                                            <td>~{c.carbon_value} kg<ApproxTag reason="Approximated CO₂e derived from simulated ML/allometric estimate." /></td>
                                            <td>₹{c.price}<ApproxTag reason="Simulated rate (₹100/kg CO₂e)." /></td>
                                            <td>{c.creator_name}</td>
                                            <td>{c.owner_name}</td>
                                            <td><span className={`status-badge status-${c.status?.toLowerCase()}`}>{c.status}</span></td>
                                            <td className="text-xs text-slate-500 max-w-[150px] truncate">{c.blockchain_tx_id}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </motion.div>
            </div>
        </div>
    );
}
