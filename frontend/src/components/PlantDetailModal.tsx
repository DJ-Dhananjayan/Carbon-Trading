import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import LiveCountdown from './LiveCountdown';
import ApproxTag from './ApproxTag';
import api from '../api';

export interface ClaimRecord {
    id: number;
    cycle_number: number;
    claim_date: string;
    next_claim_date: string;
    health_score: number;
    biomass_kg: number | string;
    carbon_stock_kg: number | string;
    co2e_kg: number | string;
    carbon_points: number | string;
    credit_id: number;
    credit_status?: string;
    blockchain_tx_id?: string;
    calculation_metadata?: any;
    created_at: string;
}

export interface ObservationRecord {
    id: number;
    plant_container_id: number;
    observation_date: string;
    image_url: string;
    secure_image_url?: string;
    species: string;
    health_score: number;
    biomass_kg: number | string;
    carbon_stock_kg: number | string;
    co2e_kg: number | string;
    daily_co2e_sequestration_kg?: number | string;
    calculation_version?: string;
    estimation_method?: string;
    calculation_metadata?: any;
    ml_confidence: number | string;
    model_version?: string;
    processing_status?: string;
    ingestion_source?: string;
    device_id?: string;
    failure_reason?: string;
    retry_count?: number;
    quality_metrics?: {
        mean_luminance?: number;
        plant_pixel_ratio?: number;
        is_unusable?: boolean;
        flags?: string[];
        [key: string]: any;
    };
    raw_ml_response?: any;
    created_at: string;
}

export interface DeviceRecord {
    id: number;
    device_id: string;
    plant_container_id: number;
    device_name: string;
    device_type: string;
    api_key_prefix: string;
    status: 'ACTIVE' | 'OFFLINE' | 'PAUSED' | 'ERROR';
    capture_time: string;
    timezone: string;
    stream_url?: string;
    last_successful_capture?: string;
    last_attempted_capture?: string;
    last_error?: string;
    created_at: string;
}

export interface RegisteredPlant {
    id: number;
    species: string;
    plant_name: string;
    original_image_url?: string;
    image_fingerprint?: string;
    created_at: string;
    last_claim_date: string;
    next_claim_date: string;
    current_health: number;
    current_biomass: number | string;
    current_carbon_stock: number | string;
    current_co2e: number | string;
    total_carbon_points: number | string;
    total_claims_count: number;
    status: string;
    days_remaining?: number;
    is_claim_locked?: boolean;
    can_claim?: boolean;
    claims?: ClaimRecord[];
    today_observed?: boolean;
    today_observation?: ObservationRecord | null;
    latest_observation?: ObservationRecord | null;
    total_observations?: number;
    observations?: ObservationRecord[];
    devices?: DeviceRecord[];
}

interface PlantDetailModalProps {
    plant: RegisteredPlant | null;
    onClose: () => void;
    onObservationAdded?: () => void;
}

export default function PlantDetailModal({ plant, onClose, onObservationAdded }: PlantDetailModalProps) {
    const navigate = useNavigate();
    const fileInputRef = useRef<HTMLInputElement>(null);
    const retryFileInputRef = useRef<HTMLInputElement>(null);
    const [activeTab, setActiveTab] = useState<'claims' | 'observations' | 'devices'>('claims');
    const [copiedTx, setCopiedTx] = useState<string | null>(null);

    // Stage 5 & 6: Daily Observation State
    const [observations, setObservations] = useState<ObservationRecord[]>([]);
    const [loadingObs, setLoadingObs] = useState(false);
    const [todayCompleted, setTodayCompleted] = useState(false);
    const [todayObservation, setTodayObservation] = useState<ObservationRecord | null>(null);
    const [selectedFile, setSelectedFile] = useState<File | null>(null);
    const [previewUrl, setPreviewUrl] = useState<string | null>(null);
    const [submittingObs, setSubmittingObs] = useState(false);
    const [retryingObs, setRetryingObs] = useState(false);
    const [obsError, setObsError] = useState<string | null>(null);
    const [obsSuccess, setObsSuccess] = useState<string | null>(null);
    const [selectedDetailObs, setSelectedDetailObs] = useState<ObservationRecord | null>(null);

    // Stage 7: Devices State
    const [devices, setDevices] = useState<DeviceRecord[]>([]);
    const [loadingDevices, setLoadingDevices] = useState(false);
    const [showAddDeviceModal, setShowAddDeviceModal] = useState(false);
    const [newDeviceName, setNewDeviceName] = useState('');
    const [newDeviceType, setNewDeviceType] = useState('ESP32-CAM');
    const [newDeviceSchedule, setNewDeviceSchedule] = useState('09:00');
    const [newDeviceTimezone, setNewDeviceTimezone] = useState(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
    const [newDeviceStreamUrl, setNewDeviceStreamUrl] = useState('');
    const [registeringDevice, setRegisteringDevice] = useState(false);
    const [registeredKeyNotice, setRegisteredKeyNotice] = useState<{ deviceId: string; apiKey: string } | null>(null);
    const [deviceError, setDeviceError] = useState<string | null>(null);
    const [deviceActionMsg, setDeviceActionMsg] = useState<string | null>(null);
    const [triggeringDevice, setTriggeringDevice] = useState<string | null>(null);

    const isLocked = plant ? (plant.is_claim_locked ?? (new Date(plant.next_claim_date) > new Date())) : false;
    const claims = plant?.claims || [];

    const getObsImageUrl = (obs?: ObservationRecord | null) => {
        if (!obs) return '';
        const token = localStorage.getItem('token');
        const tokenQuery = token ? `?token=${encodeURIComponent(token)}` : '';
        if (obs.secure_image_url) {
            return `${obs.secure_image_url}${tokenQuery}`;
        }
        if (obs.image_url && (obs.image_url.startsWith('/greencoins') || obs.image_url.startsWith('greencoins'))) {
            return `/api/user/observations/${obs.id}/image${tokenQuery}`;
        }
        return obs.image_url || '';
    };

    const fetchObservations = async () => {
        if (!plant) return;
        setLoadingObs(true);
        setObsError(null);
        try {
            const res = await api.get(`/user/plants/${plant.id}/observations`);
            const obsList: ObservationRecord[] = res.data.observations || [];
            setObservations(obsList);
            setTodayCompleted(Boolean(res.data.today_completed));
            setTodayObservation(res.data.today_observation || null);
        } catch (err: any) {
            console.error('Failed to load observations:', err);
            setObsError(err.response?.data?.error || 'Failed to load observation history.');
        } finally {
            setLoadingObs(false);
        }
    };

    const fetchDevices = async () => {
        if (!plant) return;
        setLoadingDevices(true);
        try {
            const res = await api.get(`/user/plants/${plant.id}/devices`);
            setDevices(res.data.devices || []);
        } catch (err) {
            console.error('Failed to load devices:', err);
        } finally {
            setLoadingDevices(false);
        }
    };

    useEffect(() => {
        if (plant) {
            fetchObservations();
            fetchDevices();
        }
    }, [plant?.id]);

    if (!plant) return null;

    const handleCopy = (text: string) => {
        navigator.clipboard.writeText(text);
        setCopiedTx(text);
        setTimeout(() => setCopiedTx(null), 2000);
    };

    const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (file) {
            if (!file.type.startsWith('image/')) {
                setObsError('Please select a valid image file (JPEG/PNG/WEBP).');
                return;
            }
            setSelectedFile(file);
            setPreviewUrl(URL.createObjectURL(file));
            setObsError(null);
            setObsSuccess(null);
        }
    };

    const handleClearSelectedFile = () => {
        setSelectedFile(null);
        if (previewUrl) {
            URL.revokeObjectURL(previewUrl);
            setPreviewUrl(null);
        }
        if (fileInputRef.current) {
            fileInputRef.current.value = '';
        }
    };

    const handleSubmitObservation = async () => {
        if (!selectedFile) {
            setObsError("Please select or capture today's plant image.");
            return;
        }

        setSubmittingObs(true);
        setObsError(null);
        setObsSuccess(null);

        try {
            const formData = new FormData();
            formData.append('image', selectedFile);

            await api.post(`/user/plants/${plant.id}/observations`, formData, {
                headers: { 'Content-Type': 'multipart/form-data' },
            });

            setObsSuccess("Today's daily observation analyzed and recorded successfully!");
            handleClearSelectedFile();
            await fetchObservations();
            if (onObservationAdded) {
                onObservationAdded();
            }
        } catch (err: any) {
            console.error('Submit observation error:', err);
            if (err.response?.status === 409) {
                setObsError("Notice: Today's observation has already been recorded for this plant.");
                setTodayCompleted(true);
                if (err.response.data?.observation) {
                    setTodayObservation(err.response.data.observation);
                }
            } else {
                setObsError(
                    err.response?.data?.error ||
                    'Failed to submit daily observation. Ensure the image is clear and contains the registered plant.'
                );
            }
        } finally {
            setSubmittingObs(false);
        }
    };

    const handleRetryObservation = async (file: File) => {
        if (!plant) return;
        setRetryingObs(true);
        setObsError(null);
        setObsSuccess(null);
        try {
            const formData = new FormData();
            formData.append('image', file);
            await api.post(`/user/plants/${plant.id}/observations/retry`, formData, {
                headers: { 'Content-Type': 'multipart/form-data' },
            });
            setObsSuccess('Daily observation retried and completed successfully!');
            await fetchObservations();
            if (onObservationAdded) {
                onObservationAdded();
            }
        } catch (err: any) {
            setObsError(err.response?.data?.error || 'Failed to retry observation.');
        } finally {
            setRetryingObs(false);
            if (retryFileInputRef.current) {
                retryFileInputRef.current.value = '';
            }
        }
    };

    const handleRegisterDevice = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!plant) return;
        setRegisteringDevice(true);
        setDeviceError(null);
        try {
            const res = await api.post(`/user/plants/${plant.id}/devices`, {
                device_name: newDeviceName || `${plant.species} Camera`,
                device_type: newDeviceType,
                capture_time: newDeviceSchedule,
                timezone: newDeviceTimezone,
                stream_url: newDeviceStreamUrl || undefined
            });
            setRegisteredKeyNotice({
                deviceId: res.data.device.device_id,
                apiKey: res.data.api_key
            });
            setNewDeviceName('');
            setNewDeviceStreamUrl('');
            setShowAddDeviceModal(false);
            await fetchDevices();
        } catch (err: any) {
            setDeviceError(err.response?.data?.error || 'Failed to register device.');
        } finally {
            setRegisteringDevice(false);
        }
    };

    const handleTriggerCapture = async (deviceId: string) => {
        setTriggeringDevice(deviceId);
        setDeviceActionMsg(null);
        try {
            const res = await api.post(`/user/devices/${deviceId}/trigger`);
            setDeviceActionMsg(`Capture triggered successfully! Status: ${res.data.observation?.processing_status || 'COMPLETED'}`);
            await fetchDevices();
            await fetchObservations();
            if (onObservationAdded) onObservationAdded();
        } catch (err: any) {
            setDeviceActionMsg(`Trigger failed: ${err.response?.data?.error || 'Unknown error'}`);
        } finally {
            setTriggeringDevice(null);
        }
    };

    const handleDeleteDevice = async (deviceId: string) => {
        if (!confirm('Are you sure you want to unregister this camera device?')) return;
        try {
            await api.delete(`/user/devices/${deviceId}`);
            await fetchDevices();
        } catch (err: any) {
            alert(err.response?.data?.error || 'Failed to remove device');
        }
    };

    return (
        <AnimatePresence>
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm overflow-y-auto">
                <motion.div
                    initial={{ opacity: 0, scale: 0.95, y: 20 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.95, y: 20 }}
                    className="bg-slate-900 border border-slate-700/80 rounded-2xl max-w-3xl w-full max-h-[90vh] flex flex-col shadow-2xl overflow-hidden my-8"
                >
                    {/* Header */}
                    <div className="p-6 border-b border-slate-800 flex items-start justify-between bg-slate-800/40">
                        <div className="flex items-center gap-4">
                            <div className="w-14 h-14 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-3xl overflow-hidden">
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
                                    '🪴'
                                )}
                            </div>
                            <div>
                                <div className="flex items-center gap-2">
                                    <h2 className="text-xl font-bold text-white">
                                        {plant.plant_name || plant.species}
                                    </h2>
                                    <span className="px-2 py-0.5 rounded-full text-xs font-mono bg-slate-800 text-slate-400 border border-slate-700">
                                        #PLANT-{plant.id}
                                    </span>
                                </div>
                                <div className="flex items-center gap-2 text-xs text-slate-400 mt-1 flex-wrap">
                                    <span className="capitalize text-emerald-400 font-medium">Species: {plant.species}</span>
                                    <span>•</span>
                                    <span>Registered: {new Date(plant.created_at).toLocaleDateString()}</span>
                                    <span>•</span>
                                    <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-300 font-semibold">
                                        Annual Cycle #{plant.total_claims_count || 1}
                                    </span>
                                    <span>•</span>
                                    <span className="px-2 py-0.5 rounded-full bg-teal-500/10 text-teal-300 font-semibold">
                                        {observations.length} Observations
                                    </span>
                                    <span>•</span>
                                    <span className="px-2 py-0.5 rounded-full bg-sky-500/10 text-sky-300 font-semibold">
                                        {devices.length} IoT Devices
                                    </span>
                                </div>
                            </div>
                        </div>

                        <button
                            onClick={onClose}
                            className="text-slate-400 hover:text-white p-2 rounded-lg bg-slate-800/50 hover:bg-slate-800 transition-colors"
                        >
                            ✕
                        </button>
                    </div>

                    {/* Scrollable Content */}
                    <div className="p-6 overflow-y-auto space-y-6 flex-1">
                        {/* Live Countdown & Lock Status Banner */}
                        <div className="space-y-2">
                            <LiveCountdown
                                targetDate={plant.next_claim_date}
                                lastClaimDate={plant.last_claim_date}
                                compact={false}
                            />
                        </div>

                        {/* Plant Metrics Overview */}
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                            <div className="bg-slate-800/50 p-3 rounded-xl border border-slate-700/50">
                                <p className="text-[11px] text-slate-400 flex items-center">Health Score<ApproxTag /></p>
                                <p className="text-lg font-bold text-emerald-400">~{plant.current_health}%</p>
                            </div>
                            <div className="bg-slate-800/50 p-3 rounded-xl border border-slate-700/50">
                                <p className="text-[11px] text-slate-400 flex items-center">Dry Biomass<ApproxTag /></p>
                                <p className="text-lg font-bold text-slate-200">
                                    ~{parseFloat(String(plant.current_biomass || 0)).toFixed(2)} kg
                                </p>
                            </div>
                            <div className="bg-slate-800/50 p-3 rounded-xl border border-slate-700/50">
                                <p className="text-[11px] text-slate-400 flex items-center">Total CO₂e<ApproxTag /></p>
                                <p className="text-lg font-bold text-teal-300">
                                    ~{parseFloat(String(plant.current_co2e || 0)).toFixed(2)} kg
                                </p>
                            </div>
                            <div className="bg-slate-800/50 p-3 rounded-xl border border-slate-700/50">
                                <p className="text-[11px] text-slate-400 flex items-center">Annual Points<ApproxTag /></p>
                                <p className="text-lg font-bold text-emerald-400">
                                    ~{parseFloat(String(plant.total_carbon_points || 0)).toFixed(2)}
                                </p>
                            </div>
                        </div>

                        {/* Navigation Tabs */}
                        <div className="flex border-b border-slate-800 gap-6 text-sm">
                            <button
                                onClick={() => setActiveTab('claims')}
                                className={`pb-2 font-medium transition-colors border-b-2 ${
                                    activeTab === 'claims'
                                        ? 'text-emerald-400 border-emerald-400'
                                        : 'text-slate-400 border-transparent hover:text-slate-200'
                                }`}
                            >
                                📜 Claim Cycles ({claims.length})
                            </button>
                            <button
                                onClick={() => setActiveTab('observations')}
                                className={`pb-2 font-medium transition-colors border-b-2 flex items-center gap-1.5 ${
                                    activeTab === 'observations'
                                        ? 'text-emerald-400 border-emerald-400'
                                        : 'text-slate-400 border-transparent hover:text-slate-200'
                                }`}
                            >
                                <span>📸 Daily Logs ({observations.length})</span>
                                {todayCompleted ? (
                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                                        ✓ Today Done
                                    </span>
                                ) : (
                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                                        ● Due Today
                                    </span>
                                )}
                            </button>
                            <button
                                onClick={() => setActiveTab('devices')}
                                className={`pb-2 font-medium transition-colors border-b-2 flex items-center gap-1.5 ${
                                    activeTab === 'devices'
                                        ? 'text-emerald-400 border-emerald-400'
                                        : 'text-slate-400 border-transparent hover:text-slate-200'
                                }`}
                            >
                                <span>📷 IoT Cameras ({devices.length})</span>
                                {devices.filter(d => d.status === 'ACTIVE').length > 0 && (
                                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
                                )}
                            </button>
                        </div>

                        {/* Tab 1: Claim Cycles History */}
                        {activeTab === 'claims' && (
                            <div className="space-y-3">
                                {claims.length === 0 ? (
                                    <div className="text-center py-8 text-slate-500 text-sm">
                                        No claim cycles recorded for this plant container.
                                    </div>
                                ) : (
                                    claims.map((claim) => (
                                        <div
                                            key={claim.id || claim.cycle_number}
                                            className="bg-slate-800/40 border border-slate-700/60 rounded-xl p-4 transition-all hover:border-emerald-500/30"
                                        >
                                            <div className="flex items-center justify-between mb-3">
                                                <div className="flex items-center gap-2">
                                                    <span className="px-2.5 py-1 rounded-lg text-xs font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                                                        Cycle #{claim.cycle_number}
                                                    </span>
                                                    <span className="text-xs text-slate-400">
                                                        Claimed: {new Date(claim.claim_date).toLocaleDateString()}
                                                    </span>
                                                </div>
                                                <span
                                                    className={`px-2.5 py-0.5 rounded-full text-xs font-medium ${
                                                        claim.credit_status === 'ACTIVE'
                                                            ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30'
                                                            : 'bg-slate-800 text-slate-400 border border-slate-700'
                                                    }`}
                                                >
                                                    {claim.credit_status || 'VERIFIED'}
                                                </span>
                                            </div>

                                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs bg-slate-900/60 p-3 rounded-lg border border-slate-800/80 mb-3">
                                                <div>
                                                    <span className="text-slate-500 block">Health<ApproxTag /></span>
                                                    <span className="font-semibold text-emerald-400">
                                                        ~{claim.health_score}%
                                                    </span>
                                                </div>
                                                <div>
                                                    <span className="text-slate-500 block">Dry Biomass<ApproxTag /></span>
                                                    <span className="font-semibold text-slate-300">
                                                        ~{parseFloat(String(claim.biomass_kg || 0)).toFixed(2)} kg
                                                    </span>
                                                </div>
                                                <div>
                                                    <span className="text-slate-500 block">CO₂e Issued<ApproxTag /></span>
                                                    <span className="font-semibold text-teal-300">
                                                        ~{parseFloat(String(claim.co2e_kg || 0)).toFixed(2)} kg
                                                    </span>
                                                </div>
                                                <div>
                                                    <span className="text-slate-500 block">Carbon Points<ApproxTag /></span>
                                                    <span className="font-semibold text-emerald-400">
                                                        ~{parseFloat(String(claim.carbon_points || 0)).toFixed(2)} pts
                                                    </span>
                                                </div>
                                            </div>

                                            {claim.blockchain_tx_id && (
                                                <div className="flex items-center justify-between text-[11px] text-slate-400 bg-slate-950/40 px-3 py-1.5 rounded border border-slate-800">
                                                    <span className="flex items-center gap-1">
                                                        <span>🔗</span> Blockchain TX:
                                                        <span className="font-mono text-slate-300 truncate max-w-[280px]">
                                                            {claim.blockchain_tx_id}
                                                        </span>
                                                    </span>
                                                    <button
                                                        onClick={() => handleCopy(claim.blockchain_tx_id!)}
                                                        className="text-emerald-400 hover:text-emerald-300 ml-2"
                                                    >
                                                        {copiedTx === claim.blockchain_tx_id ? '✓ Copied' : 'Copy'}
                                                    </button>
                                                </div>
                                            )}
                                        </div>
                                    ))
                                )}
                            </div>
                        )}

                        {/* Tab 2: Daily Observations (Stage 5 & 6 & 7) */}
                        {activeTab === 'observations' && (
                            <div className="space-y-6">
                                {/* Architecture Differentiation Notice */}
                                <div className="p-3.5 bg-slate-950/60 rounded-xl border border-slate-800 text-xs text-slate-400 flex items-start gap-3">
                                    <span className="text-xl">ℹ️</span>
                                    <div className="space-y-1">
                                        <p className="font-semibold text-slate-200">
                                            Architecture Distinction: Daily Telemetry vs. Annual Financial Claim
                                        </p>
                                        <p className="leading-relaxed">
                                            <span className="text-emerald-400 font-semibold">Daily Observations</span> track physical plant growth, camera drift, leaf health, and CO₂ absorption metrics. They <span className="underline">do not</span> generate immediate carbon credits or alter your 365-day claim cycle. One observation per calendar day is recorded.
                                        </p>
                                    </div>
                                </div>

                                {/* Failed Observation Warning & Safe Retry (Stage 7 Requirement 6) */}
                                {todayObservation && todayObservation.processing_status === 'FAILED' && (
                                    <div className="p-4 rounded-xl border border-red-500/40 bg-red-950/30 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                                        <div>
                                            <div className="flex items-center gap-2">
                                                <span className="text-lg">⚠️</span>
                                                <h4 className="text-sm font-bold text-red-300">
                                                    Today's Observation Ingestion Failed
                                                </h4>
                                            </div>
                                            <p className="text-xs text-slate-300 mt-1">
                                                Reason: <span className="font-semibold text-red-200">{todayObservation.failure_reason || 'Image validation or ML processing failed.'}</span>
                                                {todayObservation.retry_count ? ` • Attempt #${(todayObservation.retry_count || 0) + 1}` : ''}
                                            </p>
                                            <p className="text-[11px] text-slate-400 mt-0.5">
                                                Physical carbon stock and claim cycles remain unchanged. You can safely retry today's capture with a new photo.
                                            </p>
                                        </div>
                                        <div>
                                            <input
                                                ref={retryFileInputRef}
                                                type="file"
                                                accept="image/jpeg,image/png,image/webp"
                                                onChange={(e) => {
                                                    const f = e.target.files?.[0];
                                                    if (f) handleRetryObservation(f);
                                                }}
                                                className="hidden"
                                            />
                                            <button
                                                onClick={() => retryFileInputRef.current?.click()}
                                                disabled={retryingObs}
                                                className="btn-primary !bg-red-600 hover:!bg-red-500 !text-xs !py-2 !px-4 flex items-center gap-2 shrink-0"
                                            >
                                                <span>🔄</span>
                                                <span>{retryingObs ? 'Retrying...' : 'Retry Capture / Upload'}</span>
                                            </button>
                                        </div>
                                    </div>
                                )}

                                {/* Today's Status Banner */}
                                <div className={`p-4 rounded-xl border ${
                                    todayCompleted 
                                        ? 'bg-emerald-950/20 border-emerald-500/30' 
                                        : 'bg-amber-950/20 border-amber-500/30'
                                } flex flex-col sm:flex-row sm:items-center justify-between gap-4`}>
                                    <div>
                                        <div className="flex items-center gap-2">
                                            <span className="text-lg">{todayCompleted ? '✅' : '📷'}</span>
                                            <h4 className="text-sm font-bold text-white">
                                                {todayCompleted
                                                    ? "Today's Observation Completed"
                                                    : "Today's Observation Pending"}
                                            </h4>
                                        </div>
                                        <p className="text-xs text-slate-400 mt-1">
                                            {todayCompleted
                                                ? "Your physical plant's biological telemetry is up to date for today."
                                                : "Capture or upload today's photo manually, or allow your registered IoT camera to push it."}
                                        </p>
                                    </div>

                                    {!todayCompleted && (
                                        <button
                                            onClick={() => fileInputRef.current?.click()}
                                            className="btn-primary !text-xs !py-2 !px-4 flex items-center gap-2 self-start sm:self-auto shrink-0"
                                        >
                                            <span>📷</span>
                                            <span>Capture / Upload Today</span>
                                        </button>
                                    )}
                                </div>

                                {/* Upload Form (Shown when not completed or when selecting image) */}
                                {!todayCompleted && (
                                    <div className="bg-slate-800/40 border border-slate-700/60 rounded-xl p-5 space-y-4">
                                        <input
                                            ref={fileInputRef}
                                            type="file"
                                            accept="image/jpeg,image/png,image/webp"
                                            onChange={handleFileSelect}
                                            className="hidden"
                                        />

                                        <h4 className="text-sm font-semibold text-slate-200 flex items-center gap-2">
                                            <span>🌿</span> Record Observation for Today ({new Date().toLocaleDateString()})
                                        </h4>

                                        {!previewUrl ? (
                                            <div
                                                onClick={() => fileInputRef.current?.click()}
                                                className="border-2 border-dashed border-slate-700 hover:border-emerald-500/50 rounded-xl p-6 text-center cursor-pointer transition-colors bg-slate-900/40"
                                            >
                                                <div className="text-3xl mb-2">📸</div>
                                                <p className="text-sm font-medium text-slate-300">
                                                    Click to capture camera photo or upload image
                                                </p>
                                                <p className="text-xs text-slate-500 mt-1">
                                                    Supports JPEG, PNG, WEBP (Max 15MB)
                                                </p>
                                            </div>
                                        ) : (
                                            <div className="space-y-4">
                                                <div className="relative rounded-xl overflow-hidden max-h-60 bg-black flex items-center justify-center border border-slate-700">
                                                    <img
                                                        src={previewUrl}
                                                        alt="Observation Preview"
                                                        className="w-full max-h-60 object-contain"
                                                    />
                                                    <button
                                                        onClick={handleClearSelectedFile}
                                                        className="absolute top-2 right-2 bg-black/70 hover:bg-black text-white p-1.5 rounded-lg text-xs"
                                                    >
                                                        ✕ Remove
                                                    </button>
                                                </div>

                                                <div className="flex items-center justify-between text-xs text-slate-400">
                                                    <span>Selected: <span className="text-slate-200 font-mono">{selectedFile?.name}</span></span>
                                                    <span>{selectedFile ? (selectedFile.size / 1024).toFixed(1) + ' KB' : ''}</span>
                                                </div>

                                                <div className="flex gap-3">
                                                    <button
                                                        onClick={handleClearSelectedFile}
                                                        disabled={submittingObs}
                                                        className="btn-secondary !text-xs !py-2 flex-1"
                                                    >
                                                        Cancel
                                                    </button>
                                                    <button
                                                        onClick={handleSubmitObservation}
                                                        disabled={submittingObs}
                                                        className="btn-primary !text-xs !py-2 flex-2 flex items-center justify-center gap-2"
                                                    >
                                                        {submittingObs ? (
                                                            <>
                                                                <span className="animate-spin">⏳</span>
                                                                <span>Running ML Analysis...</span>
                                                            </>
                                                        ) : (
                                                            <>
                                                                <span>⚡</span>
                                                                <span>Analyze & Record Observation</span>
                                                            </>
                                                        )}
                                                    </button>
                                                </div>
                                            </div>
                                        )}

                                        {obsError && (
                                            <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-lg text-xs text-red-300 flex items-start gap-2">
                                                <span>⚠️</span>
                                                <span>{obsError}</span>
                                            </div>
                                        )}

                                        {obsSuccess && (
                                            <div className="p-3 bg-emerald-500/10 border border-emerald-500/30 rounded-lg text-xs text-emerald-300 flex items-start gap-2">
                                                <span>✓</span>
                                                <span>{obsSuccess}</span>
                                            </div>
                                        )}
                                    </div>
                                )}

                                {/* Today's Observation Card (if logged) */}
                                {todayObservation && todayObservation.processing_status !== 'FAILED' && (
                                    <div className="bg-slate-800/40 border border-emerald-500/40 rounded-xl p-4 space-y-3">
                                        <div className="flex items-center justify-between">
                                            <div className="flex items-center gap-2">
                                                <span className="px-2.5 py-1 rounded-lg text-xs font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                                                    Today's Telemetry Log
                                                </span>
                                                <span className="text-xs text-slate-400">
                                                    {new Date(todayObservation.observation_date).toLocaleDateString()}
                                                </span>
                                                {todayObservation.ingestion_source && (
                                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-slate-800 text-slate-300 border border-slate-700">
                                                        Source: {todayObservation.ingestion_source}
                                                    </span>
                                                )}
                                            </div>
                                            <span className="px-2 py-0.5 rounded text-[11px] font-mono bg-slate-900 text-slate-400 border border-slate-800">
                                                #OBS-{todayObservation.id}
                                            </span>
                                        </div>

                                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                            <div className="sm:col-span-1 rounded-lg overflow-hidden h-28 bg-slate-900 border border-slate-800">
                                                <img
                                                    src={getObsImageUrl(todayObservation)}
                                                    alt="Today's Plant"
                                                    className="w-full h-full object-cover"
                                                    onError={(e) => {
                                                        (e.currentTarget as HTMLElement).style.display = 'none';
                                                    }}
                                                />
                                            </div>

                                            <div className="sm:col-span-2 grid grid-cols-2 gap-2 text-xs">
                                                <div className="bg-slate-900/60 p-2 rounded-lg border border-slate-800">
                                                    <span className="text-slate-500 flex items-center text-[10px] uppercase">Health Score<ApproxTag /></span>
                                                    <span className="font-bold text-emerald-400 text-sm">
                                                        ~{parseFloat(String(todayObservation.health_score || 0)).toFixed(1)}%
                                                    </span>
                                                </div>
                                                <div className="bg-slate-900/60 p-2 rounded-lg border border-slate-800">
                                                    <span className="text-slate-500 flex items-center text-[10px] uppercase">Standing CO₂e Stock<ApproxTag /></span>
                                                    <span className="font-bold text-teal-300 text-sm">
                                                        ~{parseFloat(String(todayObservation.co2e_kg || 0)).toFixed(2)} kg
                                                    </span>
                                                    <span className="text-[10px] text-slate-500 block">
                                                        ~{parseFloat(String(todayObservation.carbon_stock_kg || 0)).toFixed(2)} kg C stored
                                                    </span>
                                                </div>
                                                <div className="bg-slate-900/60 p-2 rounded-lg border border-slate-800">
                                                    <span className="text-slate-500 flex items-center text-[10px] uppercase">Daily Absorption<ApproxTag /></span>
                                                    <span className="font-bold text-emerald-400 text-sm">
                                                        ~+{parseFloat(String(todayObservation.daily_co2e_sequestration_kg || 0)).toFixed(4)} kg/d
                                                    </span>
                                                    <span className="text-[10px] text-slate-500 block">
                                                        Approx. Rate (FAO/IPCC)
                                                    </span>
                                                </div>
                                                <div className="bg-slate-900/60 p-2 rounded-lg border border-slate-800">
                                                    <span className="text-slate-500 flex items-center text-[10px] uppercase">Biomass (Dry)<ApproxTag /></span>
                                                    <span className="font-bold text-slate-300 text-sm">
                                                        ~{parseFloat(String(todayObservation.biomass_kg || 0)).toFixed(2)} kg
                                                    </span>
                                                    <span className="text-[10px] text-slate-500 block">
                                                        Conf: {(parseFloat(String(todayObservation.ml_confidence || 0)) * 100).toFixed(0)}%
                                                    </span>
                                                </div>
                                            </div>
                                        </div>

                                        {todayObservation.quality_metrics?.flags && todayObservation.quality_metrics.flags.length > 0 && (
                                            <div className="flex flex-wrap items-center gap-1.5 pt-1">
                                                <span className="text-[10px] text-slate-400 uppercase">Camera Warnings:</span>
                                                {todayObservation.quality_metrics.flags.map((flag, idx) => (
                                                    <span key={idx} className="px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-500/10 text-amber-300 border border-amber-500/30">
                                                        ⚠️ {flag.replace(/_/g, ' ')}
                                                    </span>
                                                ))}
                                            </div>
                                        )}

                                        <div className="flex flex-wrap items-center justify-between text-[11px] text-slate-500 pt-1 border-t border-slate-800/60">
                                            <span>Model: <span className="font-mono text-slate-400">{todayObservation.model_version || 'v6.0.0-scientific-hardened'}</span></span>
                                            <span>Calc: <span className="font-mono text-emerald-400/90">{todayObservation.calculation_version || 'v6.0.0-fao-ipcc-allometric'}</span></span>
                                        </div>
                                    </div>
                                )}

                                {/* Historical Observation Timeline */}
                                <div className="space-y-3">
                                    <div className="flex items-center justify-between">
                                        <h4 className="text-sm font-semibold text-slate-300">
                                            Chronological Observation History ({observations.length})
                                        </h4>
                                        {loadingObs && <span className="text-xs text-slate-500 animate-pulse">Loading observations...</span>}
                                    </div>

                                    {observations.length === 0 ? (
                                        <div className="bg-slate-900/40 border border-slate-800 rounded-xl p-8 text-center space-y-2">
                                            <p className="text-2xl">🌱</p>
                                            <p className="text-sm font-medium text-slate-300">No observations recorded yet</p>
                                            <p className="text-xs text-slate-500 max-w-sm mx-auto">
                                                Daily observations build continuous growth history and monitor tree health over time.
                                            </p>
                                        </div>
                                    ) : (
                                        <div className="space-y-2.5">
                                            {observations.map((obs) => (
                                                <div
                                                    key={obs.id}
                                                    className="bg-slate-800/40 border border-slate-800 hover:border-slate-700 rounded-xl p-3.5 flex items-center justify-between gap-4 transition-all"
                                                >
                                                    <div className="flex items-center gap-3">
                                                        <div className="w-12 h-12 rounded-lg overflow-hidden bg-slate-900 border border-slate-700/60 shrink-0">
                                                            {obs.image_url ? (
                                                                <img
                                                                    src={getObsImageUrl(obs)}
                                                                    alt={obs.species}
                                                                    className="w-full h-full object-cover"
                                                                    onError={(e) => {
                                                                        (e.currentTarget as HTMLElement).style.display = 'none';
                                                                    }}
                                                                />
                                                            ) : (
                                                                <div className="w-full h-full flex items-center justify-center text-xs text-slate-600">
                                                                    📷
                                                                </div>
                                                            )}
                                                        </div>

                                                        <div>
                                                            <div className="flex items-center gap-2">
                                                                <span className="text-xs font-bold text-white">
                                                                    {new Date(obs.observation_date).toLocaleDateString(undefined, {
                                                                        day: 'numeric',
                                                                        month: 'short',
                                                                        year: 'numeric'
                                                                    })}
                                                                </span>
                                                                <span className="text-[10px] font-mono px-1.5 py-0.2 bg-slate-900 rounded text-slate-400 border border-slate-800">
                                                                    #OBS-{obs.id}
                                                                </span>
                                                                <span className={`text-[10px] font-semibold px-1.5 py-0.2 rounded border ${
                                                                    obs.processing_status === 'COMPLETED'
                                                                        ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                                                                        : 'bg-red-500/10 text-red-400 border-red-500/20'
                                                                }`}>
                                                                    {obs.processing_status || 'COMPLETED'}
                                                                </span>
                                                                {obs.ingestion_source && (
                                                                    <span className="text-[10px] font-mono text-slate-400">
                                                                        [{obs.ingestion_source}]
                                                                    </span>
                                                                )}
                                                            </div>
                                                            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 mt-1">
                                                                <span>Health: <strong className="text-emerald-400">~{parseFloat(String(obs.health_score || 0)).toFixed(0)}%</strong></span>
                                                                <span>•</span>
                                                                <span>Stock: <strong className="text-teal-300">~{parseFloat(String(obs.co2e_kg || 0)).toFixed(2)} kg</strong></span>
                                                                <span>•</span>
                                                                <span>Daily: <strong className="text-emerald-300">~+{parseFloat(String(obs.daily_co2e_sequestration_kg || 0)).toFixed(3)} kg/d</strong></span>
                                                                <span>•</span>
                                                                <span>Conf: <strong className="text-slate-300">{(parseFloat(String(obs.ml_confidence || 0)) * 100).toFixed(0)}%</strong></span>
                                                                <ApproxTag />
                                                            </div>
                                                        </div>
                                                    </div>

                                                    <button
                                                        onClick={() => setSelectedDetailObs(obs)}
                                                        className="text-xs text-slate-400 hover:text-emerald-300 px-2.5 py-1.5 rounded-lg bg-slate-900/60 border border-slate-800 hover:border-slate-700 transition-colors shrink-0"
                                                    >
                                                        Details →
                                                    </button>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            </div>
                        )}

                        {/* Tab 3: Camera / IoT Devices (Stage 7 Implementation) */}
                        {activeTab === 'devices' && (
                            <div className="space-y-6">
                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                                    <div>
                                        <h3 className="text-base font-bold text-white flex items-center gap-2">
                                            <span>📷</span>
                                            <span>Registered Capture Devices</span>
                                            <span className="text-xs font-normal text-slate-400 font-mono">
                                                ({devices.length} configured)
                                            </span>
                                        </h3>
                                        <p className="text-xs text-slate-400 mt-1">
                                            Connect an IoT camera (e.g. ESP32-CAM, Raspberry Pi, IP Camera) to automatically ingest daily photos at scheduled hours.
                                        </p>
                                    </div>
                                    <button
                                        onClick={() => setShowAddDeviceModal(true)}
                                        className="btn-primary !text-xs !py-2 !px-3.5 flex items-center gap-1.5 self-start sm:self-auto shrink-0"
                                    >
                                        <span>+</span>
                                        <span>Register Device</span>
                                    </button>
                                </div>

                                {/* Newly Registered Secret Key Modal Notice */}
                                {registeredKeyNotice && (
                                    <div className="p-4 rounded-xl border border-emerald-500/40 bg-emerald-950/30 space-y-3">
                                        <div className="flex items-center gap-2">
                                            <span className="text-lg">🔐</span>
                                            <h4 className="text-sm font-bold text-emerald-300">
                                                New Camera Key Generated
                                            </h4>
                                        </div>
                                        <p className="text-xs text-slate-300">
                                            Device ID: <strong className="text-white font-mono">{registeredKeyNotice.deviceId}</strong>
                                        </p>
                                        <div className="p-2.5 bg-slate-950 rounded-lg border border-slate-800 flex items-center justify-between">
                                            <code className="text-xs text-emerald-400 font-mono break-all">
                                                {registeredKeyNotice.apiKey}
                                            </code>
                                            <button
                                                onClick={() => handleCopy(registeredKeyNotice.apiKey)}
                                                className="btn-secondary !text-[11px] !py-1 !px-2.5 ml-3 shrink-0"
                                            >
                                                {copiedTx === registeredKeyNotice.apiKey ? '✓ Copied' : 'Copy Key'}
                                            </button>
                                        </div>
                                        <p className="text-[11px] text-amber-300">
                                            ⚠️ Important: Save this API key in your device's firmware or config. It is never stored in plaintext and will not be displayed again.
                                        </p>
                                        <button
                                            onClick={() => setRegisteredKeyNotice(null)}
                                            className="text-xs text-slate-400 hover:text-white underline"
                                        >
                                            Dismiss Notice
                                        </button>
                                    </div>
                                )}

                                {deviceActionMsg && (
                                    <div className="p-3 bg-slate-800 rounded-lg border border-slate-700 text-xs text-slate-200">
                                        {deviceActionMsg}
                                    </div>
                                )}

                                {loadingDevices ? (
                                    <div className="text-center py-8 text-slate-500 text-xs animate-pulse">
                                        Loading registered devices...
                                    </div>
                                ) : devices.length === 0 ? (
                                    <div className="bg-slate-900/40 border border-slate-800 rounded-xl p-8 text-center space-y-3">
                                        <p className="text-3xl">📷</p>
                                        <h4 className="text-sm font-medium text-slate-300">No Camera Devices Registered</h4>
                                        <p className="text-xs text-slate-500 max-w-sm mx-auto">
                                            Register a camera device to enable automated daily image ingestion without manual upload.
                                        </p>
                                        <button
                                            onClick={() => setShowAddDeviceModal(true)}
                                            className="btn-secondary !text-xs !py-1.5 !px-3"
                                        >
                                            + Register First Device
                                        </button>
                                    </div>
                                ) : (
                                    <div className="space-y-3">
                                        {devices.map((dev) => (
                                            <div
                                                key={dev.id}
                                                className="bg-slate-800/40 border border-slate-800 rounded-xl p-4 space-y-3"
                                            >
                                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                                    <div className="flex items-center gap-2.5">
                                                        <span className="text-xl">📷</span>
                                                        <div>
                                                            <h4 className="text-sm font-bold text-white flex items-center gap-2">
                                                                <span>{dev.device_name}</span>
                                                                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-900 text-slate-400 border border-slate-800">
                                                                    {dev.device_type}
                                                                </span>
                                                            </h4>
                                                            <p className="text-[11px] text-slate-400 font-mono">
                                                                ID: {dev.device_id} • Key: {dev.api_key_prefix}
                                                            </p>
                                                        </div>
                                                    </div>

                                                    <div className="flex items-center gap-2">
                                                        <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                                                            dev.status === 'ACTIVE'
                                                                ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30'
                                                                : dev.status === 'ERROR'
                                                                ? 'bg-red-500/10 text-red-400 border border-red-500/30'
                                                                : 'bg-slate-800 text-slate-400 border border-slate-700'
                                                        }`}>
                                                            {dev.status}
                                                        </span>
                                                        <button
                                                            onClick={() => handleTriggerCapture(dev.device_id)}
                                                            disabled={triggeringDevice === dev.device_id}
                                                            className="btn-secondary !text-xs !py-1 !px-2.5 flex items-center gap-1"
                                                            title="Trigger immediate observation capture via device"
                                                        >
                                                            <span>⚡</span>
                                                            <span>{triggeringDevice === dev.device_id ? 'Capturing...' : 'Trigger'}</span>
                                                        </button>
                                                        <button
                                                            onClick={() => handleDeleteDevice(dev.device_id)}
                                                            className="text-slate-400 hover:text-red-400 p-1.5 rounded-lg bg-slate-900 text-xs transition-colors"
                                                            title="Unregister device"
                                                        >
                                                            🗑️
                                                        </button>
                                                    </div>
                                                </div>

                                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs bg-slate-900/60 p-2.5 rounded-lg border border-slate-800/80">
                                                    <div>
                                                        <span className="text-slate-500 block text-[10px] uppercase">Daily Capture Time</span>
                                                        <span className="font-semibold text-slate-200">
                                                            {dev.capture_time} <span className="text-[10px] text-slate-400">({dev.timezone})</span>
                                                        </span>
                                                    </div>
                                                    <div>
                                                        <span className="text-slate-500 block text-[10px] uppercase">Last Success</span>
                                                        <span className="font-semibold text-emerald-400">
                                                            {dev.last_successful_capture ? new Date(dev.last_successful_capture).toLocaleDateString() : 'Never'}
                                                        </span>
                                                    </div>
                                                    <div>
                                                        <span className="text-slate-500 block text-[10px] uppercase">Last Attempt</span>
                                                        <span className="font-semibold text-slate-300">
                                                            {dev.last_attempted_capture ? new Date(dev.last_attempted_capture).toLocaleDateString() : 'Never'}
                                                        </span>
                                                    </div>
                                                    <div>
                                                        <span className="text-slate-500 block text-[10px] uppercase">Registered</span>
                                                        <span className="font-semibold text-slate-400">
                                                            {new Date(dev.created_at).toLocaleDateString()}
                                                        </span>
                                                    </div>
                                                </div>

                                                {dev.last_error && (
                                                    <div className="p-2 bg-red-500/10 border border-red-500/20 rounded text-[11px] text-red-300">
                                                        ⚠️ Device error: {dev.last_error}
                                                    </div>
                                                )}
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}
                    </div>

                    {/* Footer Actions */}
                    <div className="p-4 border-t border-slate-800 bg-slate-800/40 flex items-center justify-between">
                        <div className="text-xs text-slate-500">
                            {isLocked ? (
                                <span>🔒 Next annual claim unlocks at {new Date(plant.next_claim_date).toLocaleDateString()}</span>
                            ) : (
                                <span className="text-emerald-400 font-medium">✨ Eligible to claim annual cycle now</span>
                            )}
                        </div>

                        <div className="flex gap-3">
                            <button
                                onClick={onClose}
                                className="px-4 py-2 rounded-xl text-sm font-medium bg-slate-800 text-slate-300 hover:bg-slate-700 transition-colors"
                            >
                                Close
                            </button>
                            {!isLocked && (
                                <button
                                    onClick={() => {
                                        onClose();
                                        navigate('/user/create-credit');
                                    }}
                                    className="btn-primary text-sm !py-2 !px-4"
                                >
                                    Claim Annual Cycle →
                                </button>
                            )}
                        </div>
                    </div>
                </motion.div>
            </div>

            {/* Register Device Modal */}
            {showAddDeviceModal && (
                <div className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
                    <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl">
                        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                            <h3 className="text-base font-bold text-white flex items-center gap-2">
                                <span>📷</span> Register IoT Camera
                            </h3>
                            <button
                                onClick={() => setShowAddDeviceModal(false)}
                                className="text-slate-400 hover:text-white p-1 rounded-lg bg-slate-800"
                            >
                                ✕
                            </button>
                        </div>

                        <form onSubmit={handleRegisterDevice} className="space-y-3.5 text-xs">
                            <div>
                                <label className="block text-slate-400 mb-1">Device Name</label>
                                <input
                                    type="text"
                                    placeholder="e.g. Garden North Camera"
                                    value={newDeviceName}
                                    onChange={(e) => setNewDeviceName(e.target.value)}
                                    className="w-full !py-2 text-xs"
                                    required
                                />
                            </div>

                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label className="block text-slate-400 mb-1">Device Type</label>
                                    <select
                                        value={newDeviceType}
                                        onChange={(e) => setNewDeviceType(e.target.value)}
                                        className="w-full !py-2 text-xs bg-slate-800 border border-slate-700 rounded-lg text-white"
                                    >
                                        <option value="ESP32-CAM">ESP32-CAM</option>
                                        <option value="RASPBERRY_PI">Raspberry Pi Camera</option>
                                        <option value="IP_CAMERA">IP / RTSP Camera</option>
                                        <option value="CUSTOM_IOT">Custom IoT Device</option>
                                    </select>
                                </div>
                                <div>
                                    <label className="block text-slate-400 mb-1">Daily Capture Time</label>
                                    <input
                                        type="time"
                                        value={newDeviceSchedule}
                                        onChange={(e) => setNewDeviceSchedule(e.target.value)}
                                        className="w-full !py-2 text-xs"
                                        required
                                    />
                                </div>
                            </div>

                            <div>
                                <label className="block text-slate-400 mb-1">Device Timezone</label>
                                <input
                                    type="text"
                                    value={newDeviceTimezone}
                                    onChange={(e) => setNewDeviceTimezone(e.target.value)}
                                    placeholder="e.g. UTC, Asia/Kolkata"
                                    className="w-full !py-2 text-xs font-mono"
                                    required
                                />
                            </div>

                            <div>
                                <label className="block text-slate-400 mb-1">Stream / Snapshot URL (Optional)</label>
                                <input
                                    type="url"
                                    placeholder="http://192.168.1.100/capture or mock URL"
                                    value={newDeviceStreamUrl}
                                    onChange={(e) => setNewDeviceStreamUrl(e.target.value)}
                                    className="w-full !py-2 text-xs font-mono"
                                />
                            </div>

                            {deviceError && (
                                <div className="p-2.5 bg-red-500/10 border border-red-500/30 rounded-lg text-red-300">
                                    ⚠️ {deviceError}
                                </div>
                            )}

                            <div className="flex gap-2 pt-2">
                                <button
                                    type="button"
                                    onClick={() => setShowAddDeviceModal(false)}
                                    className="btn-secondary !w-full !py-2 !text-xs"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    disabled={registeringDevice}
                                    className="btn-primary !w-full !py-2 !text-xs"
                                >
                                    {registeringDevice ? 'Registering...' : 'Register Device'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Observation Detail Inspection Modal */}
            {selectedDetailObs && (
                <div className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
                    <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl">
                        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                            <div>
                                <h3 className="text-base font-bold text-white">Daily Observation Details</h3>
                                <p className="text-xs text-slate-400">
                                    Date: {new Date(selectedDetailObs.observation_date).toLocaleDateString()} • #OBS-{selectedDetailObs.id}
                                </p>
                            </div>
                            <button
                                onClick={() => setSelectedDetailObs(null)}
                                className="text-slate-400 hover:text-white p-1 rounded-lg bg-slate-800"
                            >
                                ✕
                            </button>
                        </div>

                        <div className="rounded-xl overflow-hidden max-h-56 bg-black flex items-center justify-center border border-slate-800">
                            <img
                                src={getObsImageUrl(selectedDetailObs)}
                                alt="Observation"
                                className="w-full max-h-56 object-contain"
                            />
                        </div>

                        <div className="grid grid-cols-2 gap-3 text-xs">
                            <div className="bg-slate-800/60 p-2.5 rounded-lg border border-slate-700/60">
                                <span className="text-slate-500 block">Species</span>
                                <span className="font-semibold text-slate-200">{selectedDetailObs.species}</span>
                            </div>
                            <div className="bg-slate-800/60 p-2.5 rounded-lg border border-slate-700/60">
                                <span className="text-slate-500 flex items-center">Health Score<ApproxTag /></span>
                                <span className="font-semibold text-emerald-400">~{selectedDetailObs.health_score}%</span>
                            </div>
                            <div className="bg-slate-800/60 p-2.5 rounded-lg border border-slate-700/60">
                                <span className="text-slate-500 flex items-center">Dry Biomass (kg)<ApproxTag /></span>
                                <span className="font-semibold text-slate-200">~{parseFloat(String(selectedDetailObs.biomass_kg)).toFixed(3)} kg</span>
                            </div>
                            <div className="bg-slate-800/60 p-2.5 rounded-lg border border-slate-700/60">
                                <span className="text-slate-500 flex items-center">Standing Carbon Stock<ApproxTag /></span>
                                <span className="font-semibold text-teal-300">~{parseFloat(String(selectedDetailObs.carbon_stock_kg)).toFixed(3)} kg C</span>
                            </div>
                            <div className="bg-slate-800/60 p-2.5 rounded-lg border border-slate-700/60">
                                <span className="text-slate-500 flex items-center">Standing CO₂e Stock<ApproxTag /></span>
                                <span className="font-semibold text-teal-400">~{parseFloat(String(selectedDetailObs.co2e_kg)).toFixed(3)} kg CO₂e</span>
                            </div>
                            <div className="bg-slate-800/60 p-2.5 rounded-lg border border-slate-700/60">
                                <span className="text-slate-500 flex items-center">Daily Sequestration Rate<ApproxTag /></span>
                                <span className="font-semibold text-emerald-400">~+{parseFloat(String(selectedDetailObs.daily_co2e_sequestration_kg || 0)).toFixed(4)} kg CO₂e/d</span>
                            </div>
                            <div className="bg-slate-800/60 p-2.5 rounded-lg border border-slate-700/60">
                                <span className="text-slate-500 block">ML Confidence</span>
                                <span className="font-semibold text-emerald-300">{(parseFloat(String(selectedDetailObs.ml_confidence)) * 100).toFixed(0)}%</span>
                            </div>
                            <div className="bg-slate-800/60 p-2.5 rounded-lg border border-slate-700/60">
                                <span className="text-slate-500 block">Ingestion Source</span>
                                <span className="font-mono text-emerald-300 text-[11px] truncate block">{selectedDetailObs.ingestion_source || 'MANUAL'}</span>
                            </div>
                        </div>

                        {selectedDetailObs.quality_metrics && (
                            <div className="text-[11px] text-slate-400 bg-slate-950/70 p-3 rounded-lg border border-slate-800 space-y-1">
                                <div className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                                    <span>📸</span> Image Quality & Drift Telemetry
                                </div>
                                <div className="grid grid-cols-2 gap-2 pt-1 text-slate-400">
                                    <div>Luminance: <strong className="text-slate-200">{selectedDetailObs.quality_metrics.mean_luminance != null ? selectedDetailObs.quality_metrics.mean_luminance.toFixed(1) : '—'}</strong></div>
                                    <div>Plant Pixels: <strong className="text-slate-200">{selectedDetailObs.quality_metrics.plant_pixel_ratio != null ? (selectedDetailObs.quality_metrics.plant_pixel_ratio * 100).toFixed(1) + '%' : '—'}</strong></div>
                                </div>
                                {selectedDetailObs.quality_metrics.flags && selectedDetailObs.quality_metrics.flags.length > 0 && (
                                    <div className="pt-1 text-amber-300 text-[10px]">
                                        Warnings: {selectedDetailObs.quality_metrics.flags.join(', ')}
                                    </div>
                                )}
                            </div>
                        )}

                        <div className="text-[11px] text-slate-400 bg-slate-950/70 p-3 rounded-lg border border-slate-800 space-y-1.5">
                            <div className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                                <span>🔬</span> Scientific Calculation Provenance
                            </div>
                            <p className="text-slate-400 leading-relaxed">
                                <strong className="text-amber-300">Simulation / Approximated Estimate:</strong> Standing Carbon ≈ Dry Biomass × 0.47 carbon fraction (IPCC 2006). Total CO₂e ≈ Carbon Stock × 44/12.
                                Daily sequestration is an approximated incremental daily capture rate, not measured physical wood growth.
                            </p>
                            <div className="pt-1 border-t border-slate-800/80 flex flex-wrap gap-x-4 gap-y-1 text-slate-500">
                                <div><strong>Method:</strong> {selectedDetailObs.estimation_method || 'allometric_growth_stage_and_health_model'}</div>
                                <div><strong>Model:</strong> {selectedDetailObs.model_version || 'v6.0.0-scientific-hardened'}</div>
                                <div><strong>Status:</strong> <span className="text-emerald-400">{selectedDetailObs.processing_status || 'COMPLETED'}</span></div>
                            </div>
                        </div>

                        <button
                            onClick={() => setSelectedDetailObs(null)}
                            className="btn-secondary !w-full !text-xs !py-2"
                        >
                            Close Details
                        </button>
                    </div>
                </div>
            )}
        </AnimatePresence>
    );
}
