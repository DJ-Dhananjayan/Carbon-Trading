import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import Sidebar from '../../components/Sidebar';
import LiveCountdown from '../../components/LiveCountdown';
import PlantDetailModal, { RegisteredPlant } from '../../components/PlantDetailModal';
import ApproxTag from '../../components/ApproxTag';
import api from '../../api';

export default function RegisteredPlants() {
    const navigate = useNavigate();
    const [plants, setPlants] = useState<RegisteredPlant[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [searchQuery, setSearchQuery] = useState('');
    const [statusFilter, setStatusFilter] = useState<'ALL' | 'LOCKED' | 'ELIGIBLE'>('ALL');
    const [selectedPlant, setSelectedPlant] = useState<RegisteredPlant | null>(null);

    const fetchPlants = async () => {
        setLoading(true);
        setError(null);
        try {
            const res = await api.get('/user/plants');
            setPlants(res.data.plants || []);
        } catch (err: any) {
            console.error('Fetch plants error:', err);
            setError(
                err.response?.data?.error ||
                (err.code === 'ERR_NETWORK'
                    ? 'Network connection error. Please verify backend is running.'
                    : 'Failed to load registered plants.')
            );
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchPlants();
    }, []);

    // Summary calculations
    const now = new Date();
    const totalPlants = plants.length;
    const lockedPlants = plants.filter(p => new Date(p.next_claim_date) > now).length;
    const eligiblePlants = plants.filter(p => new Date(p.next_claim_date) <= now).length;
    const totalPointsEarned = plants.reduce(
        (sum, p) => sum + parseFloat(String(p.total_carbon_points || 0)),
        0
    );
    const todayObservedCount = plants.filter(p => p.today_observed).length;
    const awaitingObsCount = Math.max(0, totalPlants - todayObservedCount);
    const totalObservationsCount = plants.reduce((sum, p) => sum + (p.total_observations || 0), 0);

    // Filtering
    const filteredPlants = plants.filter((plant) => {
        const matchesSearch =
            (plant.plant_name || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
            (plant.species || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
            String(plant.id).includes(searchQuery);

        const isLocked = new Date(plant.next_claim_date) > now;
        if (statusFilter === 'LOCKED') return matchesSearch && isLocked;
        if (statusFilter === 'ELIGIBLE') return matchesSearch && !isLocked;
        return matchesSearch;
    });

    return (
        <div className="flex">
            <Sidebar role="USER" />
            <div className="ml-[260px] p-8 flex-1 max-w-7xl">
                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                    {/* Header */}
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
                        <div>
                            <h1 className="text-3xl font-bold gradient-text">Registered Plants</h1>
                            <p className="text-slate-400 text-sm mt-1">
                                Physical plant containers and 365-day biological claim cycles.
                            </p>
                        </div>
                        <button
                            onClick={() => navigate('/user/create-credit')}
                            className="btn-primary flex items-center gap-2 self-start sm:self-auto"
                        >
                            <span>🌱</span>
                            <span>Register New Plant</span>
                        </button>
                    </div>

                    {/* Summary KPI Cards */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 mb-8">
                        <div className="stat-card">
                            <p className="text-slate-400 text-xs uppercase tracking-wider">Registered Plants</p>
                            <p className="text-2xl font-bold text-emerald-400 mt-1">{totalPlants}</p>
                            <p className="text-slate-500 text-[11px] mt-1">1 Physical Tree = 1 Container</p>
                        </div>

                        <div className="stat-card">
                            <p className="text-slate-400 text-xs uppercase tracking-wider">Locked In 365-Day Cycle</p>
                            <p className="text-2xl font-bold text-amber-400 mt-1">{lockedPlants}</p>
                            <p className="text-slate-500 text-[11px] mt-1">Annual cycle in progress</p>
                        </div>

                        <div className="stat-card">
                            <p className="text-slate-400 text-xs uppercase tracking-wider">Eligible For Renewal</p>
                            <p className="text-2xl font-bold text-emerald-300 mt-1">{eligiblePlants}</p>
                            <p className="text-slate-500 text-[11px] mt-1">Ready for annual claim</p>
                        </div>

                        <div className="stat-card">
                            <p className="text-slate-400 text-xs uppercase tracking-wider">Today's Observations</p>
                            <p className="text-2xl font-bold text-teal-300 mt-1">
                                {todayObservedCount} <span className="text-xs font-normal text-slate-400">/ {totalPlants}</span>
                            </p>
                            <p className="text-slate-500 text-[11px] mt-1">
                                {awaitingObsCount === 0 && totalPlants > 0 ? (
                                    <span className="text-emerald-400 font-medium">✓ All logged today</span>
                                ) : (
                                    <span>{awaitingObsCount} awaiting capture</span>
                                )}
                            </p>
                        </div>

                        <div className="stat-card">
                            <p className="text-slate-400 text-xs uppercase tracking-wider">Total Carbon Points</p>
                            <p className="text-2xl font-bold text-emerald-400 mt-1">
                                {totalPointsEarned.toFixed(2)}
                            </p>
                            <p className="text-slate-500 text-[11px] mt-1">{totalObservationsCount} telemetry logs</p>
                        </div>
                    </div>

                    {/* Search & Filters Bar */}
                    <div className="card mb-6 p-4 flex flex-col sm:flex-row items-center justify-between gap-4">
                        <div className="w-full sm:w-72 relative">
                            <input
                                type="text"
                                placeholder="Search by name, species, ID..."
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                className="!py-2 !pl-9 text-sm"
                            />
                            <span className="absolute left-3 top-2.5 text-slate-500 text-sm">🔍</span>
                        </div>

                        <div className="flex items-center gap-2 self-start sm:self-auto w-full sm:w-auto">
                            <button
                                onClick={() => setStatusFilter('ALL')}
                                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                                    statusFilter === 'ALL'
                                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                                        : 'bg-slate-800/80 text-slate-400 hover:text-slate-200'
                                }`}
                            >
                                All ({totalPlants})
                            </button>
                            <button
                                onClick={() => setStatusFilter('LOCKED')}
                                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1 ${
                                    statusFilter === 'LOCKED'
                                        ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                                        : 'bg-slate-800/80 text-slate-400 hover:text-slate-200'
                                }`}
                            >
                                <span>🔒</span>
                                <span>Locked ({lockedPlants})</span>
                            </button>
                            <button
                                onClick={() => setStatusFilter('ELIGIBLE')}
                                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1 ${
                                    statusFilter === 'ELIGIBLE'
                                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                                        : 'bg-slate-800/80 text-slate-400 hover:text-slate-200'
                                }`}
                            >
                                <span>✨</span>
                                <span>Eligible ({eligiblePlants})</span>
                            </button>
                        </div>
                    </div>

                    {/* Content Section */}
                    {loading ? (
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                            {[1, 2, 3].map((i) => (
                                <div key={i} className="card animate-pulse p-6 space-y-4">
                                    <div className="h-32 bg-slate-800/70 rounded-xl"></div>
                                    <div className="h-4 bg-slate-800/70 rounded w-3/4"></div>
                                    <div className="h-3 bg-slate-800/70 rounded w-1/2"></div>
                                </div>
                            ))}
                        </div>
                    ) : error ? (
                        <div className="card text-center py-12 border-red-500/30 bg-red-500/5">
                            <p className="text-3xl mb-3">⚠️</p>
                            <h3 className="text-lg font-semibold text-red-400 mb-2">Unable to Load Plants</h3>
                            <p className="text-sm text-slate-400 mb-6">{error}</p>
                            <button onClick={fetchPlants} className="btn-secondary !text-xs !py-2 !px-4">
                                🔄 Retry Connection
                            </button>
                        </div>
                    ) : filteredPlants.length === 0 ? (
                        <div className="card text-center py-16">
                            <div className="w-16 h-16 rounded-full bg-emerald-500/10 text-emerald-400 flex items-center justify-center text-3xl mx-auto mb-4 border border-emerald-500/20">
                                🪴
                            </div>
                            <h3 className="text-lg font-semibold text-slate-200 mb-1">
                                {searchQuery || statusFilter !== 'ALL'
                                    ? 'No Matching Registered Plants'
                                    : 'No Registered Plants Yet'}
                            </h3>
                            <p className="text-sm text-slate-400 max-w-md mx-auto mb-6">
                                {searchQuery || statusFilter !== 'ALL'
                                    ? 'Try adjusting your search query or filter settings.'
                                    : 'Every physical tree you register gets its own unique container with 365-day annual claim tracking.'}
                            </p>
                            {!searchQuery && statusFilter === 'ALL' && (
                                <button
                                    onClick={() => navigate('/user/create-credit')}
                                    className="btn-primary"
                                >
                                    🌱 Register Your First Plant →
                                </button>
                            )}
                        </div>
                    ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                            {filteredPlants.map((plant) => {
                                const isLocked = new Date(plant.next_claim_date) > now;
                                return (
                                    <motion.div
                                        key={plant.id}
                                        whileHover={{ y: -3 }}
                                        className="card flex flex-col justify-between overflow-hidden !p-0 border border-slate-700/60 hover:border-emerald-500/40 transition-all"
                                    >
                                        {/* Card Media Header */}
                                        <div className="relative h-44 bg-gradient-to-br from-slate-800 to-slate-900 overflow-hidden flex items-center justify-center">
                                            {plant.original_image_url ? (
                                                <img
                                                    src={plant.original_image_url}
                                                    alt={plant.plant_name || plant.species}
                                                    className="w-full h-full object-cover"
                                                    onError={(e) => {
                                                        (e.currentTarget as HTMLElement).style.display = 'none';
                                                    }}
                                                />
                                            ) : (
                                                <span className="text-5xl opacity-40">🪴</span>
                                            )}

                                            <div className="absolute inset-0 bg-gradient-to-t from-slate-900 via-transparent to-black/30"></div>

                                            {/* Container ID Badge */}
                                            <div className="absolute top-3 left-3">
                                                <span className="px-2.5 py-1 rounded-full text-xs font-mono font-bold bg-slate-900/80 text-emerald-300 border border-emerald-500/30 backdrop-blur-md shadow-lg">
                                                    #PLANT-{plant.id}
                                                </span>
                                            </div>

                                            {/* Cycle Badge */}
                                            <div className="absolute top-3 right-3">
                                                <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-slate-900/80 text-white border border-slate-700 backdrop-blur-md shadow-lg">
                                                    Cycle #{plant.total_claims_count || 1}
                                                </span>
                                            </div>

                                            {/* Species tag overlay */}
                                            <div className="absolute bottom-3 left-3">
                                                <span className="px-2 py-0.5 rounded text-[11px] font-semibold uppercase tracking-wider bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 backdrop-blur-md">
                                                    {plant.species}
                                                </span>
                                            </div>
                                        </div>

                                        {/* Card Body */}
                                        <div className="p-5 flex-1 flex flex-col justify-between space-y-4">
                                            <div>
                                                <h3 className="text-lg font-bold text-white mb-1 truncate">
                                                    {plant.plant_name || `${plant.species} Container`}
                                                </h3>
                                                <p className="text-xs text-slate-400">
                                                    Registered: {new Date(plant.created_at).toLocaleDateString()}
                                                </p>
                                            </div>

                                            {/* Metrics Strip */}
                                            <div className="grid grid-cols-3 gap-2 bg-slate-900/60 p-2.5 rounded-xl border border-slate-800 text-center">
                                                <div>
                                                    <span className="text-[10px] text-slate-500 block uppercase">Health</span>
                                                    <span className="text-xs font-bold text-emerald-400">~{plant.current_health}%</span>
                                                </div>
                                                <div>
                                                    <span className="text-[10px] text-slate-500 block uppercase">Biomass</span>
                                                    <span className="text-xs font-bold text-slate-300">
                                                        ~{parseFloat(String(plant.current_biomass || 0)).toFixed(1)} kg
                                                    </span>
                                                </div>
                                                <div>
                                                    <span className="text-[10px] text-slate-500 block uppercase">Points</span>
                                                    <span className="text-xs font-bold text-teal-300">
                                                        ~{parseFloat(String(plant.total_carbon_points || 0)).toFixed(1)}
                                                    </span>
                                                </div>
                                            </div>
                                            <div className="flex justify-center -mt-2">
                                                <ApproxTag label="~approx metrics" reason="Health, biomass, and carbon points are approximated by simulated ML & allometric models." className="!ml-0" />
                                            </div>

                                            {/* Daily Observation Telemetry Status */}
                                            <div className="flex items-center justify-between text-xs px-3 py-2 rounded-xl bg-slate-950/60 border border-slate-800">
                                                <span className="text-slate-400 flex items-center gap-1.5 text-[11px]">
                                                    <span>📸</span>
                                                    <span>Today's Log:</span>
                                                </span>
                                                {plant.today_observed ? (
                                                    <span className="text-emerald-400 font-semibold text-[11px] flex items-center gap-1">
                                                        <span>✓</span> Logged ({plant.total_observations || 1} logs)
                                                    </span>
                                                ) : (
                                                    <span className="text-amber-400 font-medium text-[11px] flex items-center gap-1">
                                                        <span>●</span> Awaiting Capture
                                                    </span>
                                                )}
                                            </div>

                                            {/* Live Claim Countdown Strip */}
                                            <div className="pt-1">
                                                <LiveCountdown
                                                    targetDate={plant.next_claim_date}
                                                    lastClaimDate={plant.last_claim_date}
                                                    compact={false}
                                                />
                                            </div>

                                            {/* Card Footer Actions */}
                                            <div className="pt-2 flex items-center gap-2 border-t border-slate-800/80">
                                                <button
                                                    onClick={() => setSelectedPlant(plant)}
                                                    className="btn-secondary !py-2 !px-3 text-xs flex-1 text-center"
                                                >
                                                    🔍 Details & Observations
                                                </button>

                                                {!isLocked && (
                                                    <button
                                                        onClick={() => navigate('/user/create-credit')}
                                                        className="btn-primary !py-2 !px-3 text-xs"
                                                    >
                                                        Claim Cycle →
                                                    </button>
                                                )}
                                            </div>
                                        </div>
                                    </motion.div>
                                );
                            })}
                        </div>
                    )}

                    {/* Plant Detail & History Modal */}
                    <PlantDetailModal
                        plant={selectedPlant}
                        onClose={() => setSelectedPlant(null)}
                        onObservationAdded={fetchPlants}
                    />
                </motion.div>
            </div>
        </div>
    );
}
