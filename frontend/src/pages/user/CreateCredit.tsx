import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import Sidebar from '../../components/Sidebar';
import LiveCountdown from '../../components/LiveCountdown';
import ApproxTag from '../../components/ApproxTag';
import api from '../../api';

export default function CreateCredit() {
    const [plantDetails, setPlantDetails] = useState('');
    const [image, setImage] = useState<File | null>(null);
    const [imagePreview, setImagePreview] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [loadingStep, setLoadingStep] = useState('');
    const [result, setResult] = useState<any>(null);
    const [error, setError] = useState('');
    const navigate = useNavigate();

    const handleImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        setError('');
        const file = e.target.files?.[0] || null;

        if (!file) {
            setImage(null);
            setImagePreview(null);
            return;
        }

        // Validate image mime type
        if (!file.type.startsWith('image/')) {
            setError('Invalid file format. Please upload a valid image (PNG, JPG, JPEG, WEBP).');
            setImage(null);
            setImagePreview(null);
            return;
        }

        // Validate file size (10 MB limit)
        const maxSizeBytes = 10 * 1024 * 1024;
        if (file.size > maxSizeBytes) {
            setError('Image file is too large (maximum size is 10 MB). Please choose a smaller image.');
            setImage(null);
            setImagePreview(null);
            return;
        }

        setImage(file);
        const reader = new FileReader();
        reader.onloadend = () => {
            setImagePreview(reader.result as string);
        };
        reader.readAsDataURL(file);
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError('');
        setResult(null);

        if (!image) {
            setError('A clear plant or leaf photo is required for AI identification and biological verification.');
            return;
        }

        setLoading(true);
        setLoadingStep('Uploading plant photo to secure storage...');

        try {
            const formData = new FormData();
            formData.append('plant_name', plantDetails);
            formData.append('plant_details', plantDetails);
            formData.append('plant_image', image);
            formData.append('leaf_image', image);

            setTimeout(() => {
                setLoadingStep('Running AI model: species identification & allometric biomass calculation...');
            }, 800);

            setTimeout(() => {
                setLoadingStep('Matching Registered Plant container & verifying 365-day claim cycle...');
            }, 1800);

            const res = await api.post('/user/credits', formData, {
                headers: { 'Content-Type': 'multipart/form-data' },
            });

            setResult(res.data);
        } catch (err: any) {
            console.error('Submit credit error:', err);
            if (!err.response) {
                setError('Network connection failure. Please check if the server is running and try again.');
            } else if (err.response.status === 401) {
                setError('Authentication expired. Please log in again.');
            } else if (err.response.status === 500) {
                setError(err.response.data?.error || 'Backend processing error. Please check ML microservice status.');
            } else {
                setError(err.response.data?.error || 'Failed to process plant claim.');
            }
        } finally {
            setLoading(false);
            setLoadingStep('');
        }
    };

    const handleReset = () => {
        setResult(null);
        setError('');
        setPlantDetails('');
        setImage(null);
        setImagePreview(null);
    };

    return (
        <div className="flex">
            <Sidebar role="USER" />
            <div className="ml-[260px] p-8 flex-1 max-w-4xl">
                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                    <div className="flex items-center justify-between mb-8">
                        <div>
                            <h1 className="text-3xl font-bold gradient-text">Verify Plant & Claim Carbon</h1>
                            <p className="text-slate-400 text-sm mt-1">
                                Stage 3 & 4: Registered plant matching with 365-day biological claim lock.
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

                    {/* Result Card: Existing Plant (Duplicate before 365 days) */}
                    {result && result.status === 'existing_plant' && !result.claim_allowed && (
                        <div className="card border-amber-500/40 bg-gradient-to-br from-amber-500/10 via-slate-900 to-slate-900 space-y-6">
                            <div className="flex items-start gap-4">
                                <div className="w-12 h-12 rounded-xl bg-amber-500/20 text-amber-300 flex items-center justify-center text-2xl shrink-0 border border-amber-500/30">
                                    🔒
                                </div>
                                <div className="flex-1">
                                    <div className="flex items-center gap-2 mb-1">
                                        <h2 className="text-xl font-bold text-amber-300">
                                            Duplicate Plant Detected (Claim Cycle Locked)
                                        </h2>
                                        <span className="px-2 py-0.5 rounded-full text-xs font-mono font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                                            #PLANT-{result.plant_container_id}
                                        </span>
                                    </div>
                                    <p className="text-sm text-slate-300 leading-relaxed">
                                        {result.message ||
                                            'This plant has already been registered and claimed for the current 365-day cycle.'}
                                    </p>
                                </div>
                            </div>

                            {/* Live Countdown Widget */}
                            <div className="bg-slate-950/60 p-4 rounded-xl border border-slate-800">
                                <LiveCountdown
                                    targetDate={result.next_claim_date}
                                    lastClaimDate={result.last_claim_date}
                                    compact={false}
                                />
                            </div>

                            {/* Audit Integrity Notice */}
                            <div className="bg-amber-500/5 p-4 rounded-xl border border-amber-500/20 text-xs text-slate-400 space-y-1">
                                <p className="font-semibold text-amber-400">🛡️ Anti-Fraud Protocol Applied:</p>
                                <p>• Scoped strictly to your user account via 85% perceptual image fingerprinting.</p>
                                <p>• Zero duplicate credits, blockchain assets, or wallet points were generated.</p>
                                <p>• Your existing plant container remains untouched until the next 365-day cycle opens.</p>
                            </div>

                            <div className="flex flex-wrap gap-3 pt-2">
                                <button
                                    onClick={() => navigate('/user/plants')}
                                    className="btn-primary"
                                >
                                    🪴 View Plant in Registered Plants →
                                </button>
                                <button
                                    onClick={handleReset}
                                    className="btn-secondary"
                                >
                                    Upload a Different Plant
                                </button>
                            </div>
                        </div>
                    )}

                    {/* Result Card: New Plant (Cycle 1) or Annual Cycle Claim (Cycle >= 2) */}
                    {result && result.claim_allowed && (
                        <div className="card border-emerald-500/40 bg-gradient-to-br from-emerald-500/10 via-slate-900 to-slate-900 space-y-6">
                            <div className="flex items-start gap-4">
                                <div className="w-12 h-12 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center text-2xl shrink-0 border border-emerald-500/30">
                                    {result.status === 'annual_cycle' ? '✨' : '🌱'}
                                </div>
                                <div className="flex-1">
                                    <div className="flex items-center gap-2 mb-1">
                                        <h2 className="text-xl font-bold text-emerald-400">
                                            {result.status === 'annual_cycle'
                                                ? `Annual Growth Claim Issued (Cycle #${result.cycle_number})!`
                                                : `New Plant Registered (Container #PLANT-${result.plant_container_id})!`}
                                        </h2>
                                        <span className="px-2 py-0.5 rounded-full text-xs font-mono font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                                            Cycle #{result.cycle_number || 1}
                                        </span>
                                    </div>
                                    <p className="text-sm text-slate-300">
                                        {result.status === 'annual_cycle'
                                            ? 'Annual growth verified! New carbon credits and wallet points successfully credited.'
                                            : 'First claim cycle completed! Your physical plant container has been established.'}
                                    </p>
                                </div>
                            </div>

                            {/* Scientific & Financial Verification Stats */}
                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 bg-slate-950/60 p-4 rounded-xl border border-slate-800">
                                <div>
                                    <p className="text-slate-500 text-xs uppercase">Species</p>
                                    <p className="text-emerald-300 font-semibold mt-0.5">
                                        {result.ml_prediction?.species || 'Verified Species'}
                                    </p>
                                </div>
                                <div>
                                    <p className="text-slate-500 text-xs uppercase flex items-center">Dry Biomass<ApproxTag reason="Estimated dry biomass from simulated allometric scaling." /></p>
                                    <p className="text-slate-200 font-semibold mt-0.5">
                                        ~{parseFloat(
                                            String(
                                                result.ml_prediction?.dry_biomass_kg ||
                                                result.ml_prediction?.carbon_analysis?.dry_biomass_kg ||
                                                1.0
                                            )
                                        ).toFixed(2)}{' '}
                                        kg
                                    </p>
                                </div>
                                <div>
                                    <p className="text-slate-500 text-xs uppercase flex items-center">Carbon Points Earned<ApproxTag reason="Approximated points (1 pt ≈ 1 kg CO₂e)." /></p>
                                    <p className="text-emerald-400 font-bold text-lg mt-0.5">
                                        ~+{parseFloat(String(result.carbon_points || 0)).toFixed(2)} pts
                                    </p>
                                </div>
                                <div>
                                    <p className="text-slate-500 text-xs uppercase flex items-center">Health Score<ApproxTag reason="Estimated plant health from simulated RandomForest model." /></p>
                                    <p className="text-teal-300 font-semibold mt-0.5">
                                        ~{result.ml_prediction?.plant_health || 70}%
                                    </p>
                                </div>
                                <div>
                                    <p className="text-slate-500 text-xs uppercase">Credit Status</p>
                                    <p className="text-emerald-400 font-semibold mt-0.5">
                                        {result.credit?.status || 'LISTED'}
                                    </p>
                                </div>
                                <div>
                                    <p className="text-slate-500 text-xs uppercase">Next Claim Window</p>
                                    <p className="text-amber-400 font-semibold mt-0.5">In 365 Days</p>
                                </div>
                            </div>

                            {/* Blockchain Verification Hash */}
                            {result.credit?.blockchain_tx_id && (
                                <div className="bg-slate-900/80 p-3 rounded-xl border border-slate-800 text-xs flex items-center justify-between">
                                    <span className="text-slate-400 flex items-center gap-1.5">
                                        <span>⛓️</span> Blockchain Asset TX:
                                        <span className="font-mono text-emerald-400 truncate max-w-[320px]">
                                            {result.credit.blockchain_tx_id}
                                        </span>
                                    </span>
                                    <span className="px-2 py-0.5 rounded text-[10px] bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                                        Verified
                                    </span>
                                </div>
                            )}

                            {/* Action Buttons */}
                            <div className="flex flex-wrap gap-3 pt-2">
                                <button
                                    onClick={() => navigate('/user/plants')}
                                    className="btn-primary"
                                >
                                    🪴 View Registered Plants →
                                </button>
                                <button
                                    onClick={() => navigate('/user/credits')}
                                    className="btn-secondary"
                                >
                                    View Marketplace Credits
                                </button>
                                <button
                                    onClick={handleReset}
                                    className="px-4 py-2 rounded-xl text-sm text-slate-400 hover:text-white transition-colors"
                                >
                                    + Register Another Plant
                                </button>
                            </div>
                        </div>
                    )}

                    {/* Form Section (when no result is displayed) */}
                    {!result && (
                        <form onSubmit={handleSubmit} className="card flex flex-col gap-6">
                            {error && (
                                <div className="bg-red-500/10 border border-red-500/30 rounded-xl p-4 text-red-400 text-sm flex items-start gap-3">
                                    <span className="text-xl">⚠️</span>
                                    <div className="flex-1">
                                        <p className="font-semibold mb-0.5">Verification Error</p>
                                        <p>{error}</p>
                                    </div>
                                </div>
                            )}

                            <div>
                                <label className="text-sm font-medium text-slate-300 mb-1.5 block">
                                    Plant Name or Identifier
                                </label>
                                <input
                                    type="text"
                                    value={plantDetails}
                                    onChange={(e) => setPlantDetails(e.target.value)}
                                    placeholder="e.g. Backyard Oak Tree Alpha"
                                    required
                                    className="w-full bg-slate-800 border border-slate-700 rounded-xl p-3 text-white focus:outline-none focus:border-emerald-500"
                                />
                                <p className="text-xs text-slate-500 mt-1">
                                    Give this physical plant a recognizable label for your Registered Plants container.
                                </p>
                            </div>

                            <div>
                                <label className="text-sm font-medium text-slate-300 mb-1.5 block">
                                    Plant Photo (Required for Perceptual Identification)
                                </label>

                                <div className="border-2 border-dashed border-slate-700/80 rounded-2xl p-6 text-center hover:border-emerald-500/50 transition-colors bg-slate-900/40">
                                    {imagePreview ? (
                                        <div className="space-y-4">
                                            <div className="w-48 h-48 mx-auto rounded-xl overflow-hidden border border-emerald-500/40 shadow-lg">
                                                <img
                                                    src={imagePreview}
                                                    alt="Preview"
                                                    className="w-full h-full object-cover"
                                                />
                                            </div>
                                            <div className="flex items-center justify-center gap-3">
                                                <span className="text-xs text-slate-400 font-mono">
                                                    {image?.name} ({((image?.size || 0) / 1024).toFixed(0)} KB)
                                                </span>
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setImage(null);
                                                        setImagePreview(null);
                                                    }}
                                                    className="text-xs text-red-400 hover:text-red-300 underline"
                                                >
                                                    Remove photo
                                                </button>
                                            </div>
                                        </div>
                                    ) : (
                                        <div className="space-y-2">
                                            <div className="text-4xl mb-2">📸</div>
                                            <input
                                                type="file"
                                                accept="image/*"
                                                onChange={handleImageChange}
                                                className="text-sm text-slate-400 file:mr-4 file:py-2.5 file:px-5 file:rounded-xl file:border-0 file:text-sm file:font-semibold file:bg-emerald-500/15 file:text-emerald-400 hover:file:bg-emerald-500/25 cursor-pointer"
                                                required
                                            />
                                            <p className="text-xs text-slate-500 pt-2">
                                                Upload a clear photo of the leaf or whole tree. Max size: 10 MB.
                                            </p>
                                        </div>
                                    )}
                                </div>
                            </div>

                            {/* Scientific & Anti-Fraud Process Note */}
                            <div className="bg-slate-800/40 p-4 rounded-xl border border-slate-700/50 space-y-2">
                                <h3 className="text-sm font-semibold text-emerald-400 flex items-center gap-2">
                                    <span>🔬</span> Stage 3 & 4 Verification Pipeline:
                                </h3>
                                <ul className="text-xs text-slate-400 space-y-1.5 ml-5 list-disc leading-relaxed">
                                    <li>
                                        <strong className="text-slate-300">Identity Matching:</strong> Computes a
                                        perceptual fingerprint to find if this plant matches an existing container
                                        belonging to you (85% threshold).
                                    </li>
                                    <li>
                                        <strong className="text-slate-300">365-Day Claim Cycle:</strong> New plants
                                        receive Cycle #1 immediately. Existing plants are locked until 1 full year has
                                        elapsed from their last claim date.
                                    </li>
                                    <li>
                                        <strong className="text-slate-300">Approximate Formula (Simulation):</strong> Converts
                                        estimated dry biomass to carbon stock (× 0.47) and CO₂e
                                        (× 44/12), granting ~1 Point per kg CO₂e. Values are approximated for demo purposes.
                                    </li>
                                </ul>
                            </div>

                            <button
                                type="submit"
                                className="btn-primary flex items-center justify-center gap-2 !py-3"
                                disabled={loading}
                            >
                                {loading ? (
                                    <>
                                        <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin"></span>
                                        <span>{loadingStep || 'Processing Verification...'}</span>
                                    </>
                                ) : (
                                    <>
                                        <span>🌱</span>
                                        <span>Verify Plant & Claim Carbon Points</span>
                                    </>
                                )}
                            </button>
                        </form>
                    )}
                </motion.div>
            </div>
        </div>
    );
}
