import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import Sidebar from '../../components/Sidebar';
import ApproxTag from '../../components/ApproxTag';
import api from '../../api';

export default function GovDashboard() {
    const [data, setData] = useState<any>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const loadDashboard = () => {
        setLoading(true);
        setError(null);
        api.get('/government/dashboard')
            .then(r => setData(r.data))
            .catch(err => {
                console.error('Government dashboard load error:', err);
                setError(err.response?.data?.error || err.message || 'Failed to load government regulatory metrics');
            })
            .finally(() => setLoading(false));
    };

    useEffect(() => {
        loadDashboard();
    }, []);

    if (loading) {
        return (
            <div className="flex">
                <Sidebar role="GOVERNMENT" />
                <div className="ml-[260px] p-8 flex-1 flex items-center justify-center min-h-[60vh]">
                    <div className="text-center">
                        <div className="w-12 h-12 border-4 border-purple-500/20 border-t-purple-500 rounded-full animate-spin mx-auto mb-4"></div>
                        <p className="text-slate-400 font-medium">Loading national carbon registry & auditing data...</p>
                    </div>
                </div>
            </div>
        );
    }

    if (error) {
        return (
            <div className="flex">
                <Sidebar role="GOVERNMENT" />
                <div className="ml-[260px] p-8 flex-1">
                    <div className="card max-w-lg mx-auto text-center py-10 border-red-500/30 bg-red-500/5">
                        <div className="text-5xl mb-4">⚠️</div>
                        <h2 className="text-xl font-bold text-white mb-2">Unable to Load Government Dashboard</h2>
                        <p className="text-slate-400 text-sm mb-6">{error}</p>
                        <button onClick={loadDashboard} className="btn-primary">
                            🔄 Retry Connection
                        </button>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div className="flex">
            <Sidebar role="GOVERNMENT" />
            <div className="ml-[260px] p-8 flex-1">
                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                    <h1 className="text-3xl font-bold mb-8" style={{ color: '#a78bfa' }}>Government Dashboard</h1>

                    <div className="grid grid-cols-1 md:grid-cols-5 gap-4 mb-8">
                        {[
                            { label: 'Total Users', value: data?.total_users || 0, color: '#a78bfa', approx: false },
                            { label: 'Total Credits', value: data?.total_credits || 0, color: '#10b981', approx: false },
                            { label: 'Transactions', value: data?.total_transactions || 0, color: '#60a5fa', approx: false },
                            { label: 'Carbon (kg)', value: `~${Number(data?.total_carbon_value || 0).toFixed(1)}`, color: '#f59e0b', approx: true },
                            { label: 'Revenue (₹)', value: Number(data?.total_revenue || 0).toFixed(0), color: '#ef4444', approx: true },
                        ].map((s, i) => (
                            <div key={i} className="stat-card">
                                <p className="text-slate-400 text-xs flex items-center">
                                    {s.label}
                                    {s.approx && <ApproxTag reason={s.label.includes('Carbon') ? 'Sum of approximated CO₂e credit estimates.' : 'Simulated revenue from demo marketplace orders.'} />}
                                </p>
                                <p className="text-2xl font-bold mt-1" style={{ color: s.color }}>{s.value}</p>
                            </div>
                        ))}
                    </div>

                    <div className="card">
                        <h2 className="text-lg font-semibold text-purple-400 mb-4">Recent Activity</h2>
                        {data?.recent_activity?.length > 0 ? (
                            <table>
                                <thead><tr><th>Type</th><th>Species</th><th>From</th><th>To</th><th>Amount</th><th>Date</th></tr></thead>
                                <tbody>
                                    {data.recent_activity.map((a: any) => (
                                        <tr key={a.id}>
                                            <td><span className={`status-badge ${a.tx_type === 'CREATION' ? 'status-listed' : 'status-sold'}`}>{a.tx_type}</span></td>
                                            <td>{a.plant_species}</td>
                                            <td>{a.from_name}</td>
                                            <td>{a.to_name}</td>
                                            <td>₹{a.amount || 0}</td>
                                            <td>{new Date(a.created_at).toLocaleDateString()}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        ) : (
                            <p className="text-slate-500 text-sm">No activity yet.</p>
                        )}
                    </div>
                </motion.div>
            </div>
        </div>
    );
}
