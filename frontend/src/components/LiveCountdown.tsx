import { useState, useEffect } from 'react';

interface LiveCountdownProps {
    targetDate: string | Date;
    lastClaimDate?: string | Date;
    compact?: boolean;
    onEligibleChange?: (isEligible: boolean) => void;
}

interface TimeRemaining {
    totalMs: number;
    days: number;
    hours: number;
    minutes: number;
    seconds: number;
    isEligible: boolean;
}

function calculateTimeRemaining(target: string | Date): TimeRemaining {
    const targetMs = new Date(target).getTime();
    const nowMs = Date.now();
    const diff = targetMs - nowMs;

    if (diff <= 0 || isNaN(targetMs)) {
        return {
            totalMs: 0,
            days: 0,
            hours: 0,
            minutes: 0,
            seconds: 0,
            isEligible: true
        };
    }

    const seconds = Math.floor((diff / 1000) % 60);
    const minutes = Math.floor((diff / (1000 * 60)) % 60);
    const hours = Math.floor((diff / (1000 * 60 * 60)) % 24);
    const days = Math.floor(diff / (1000 * 60 * 60 * 24));

    return {
        totalMs: diff,
        days,
        hours,
        minutes,
        seconds,
        isEligible: false
    };
}

export default function LiveCountdown({ targetDate, lastClaimDate, compact = false, onEligibleChange }: LiveCountdownProps) {
    const [timeLeft, setTimeLeft] = useState<TimeRemaining>(() => calculateTimeRemaining(targetDate));

    useEffect(() => {
        const update = () => {
            const rem = calculateTimeRemaining(targetDate);
            setTimeLeft(rem);
            if (onEligibleChange) {
                onEligibleChange(rem.isEligible);
            }
        };

        update();
        const timer = setInterval(update, 1000);
        return () => clearInterval(timer);
    }, [targetDate]);

    // Calculate percentage progress through the 365-day cycle if lastClaimDate is provided
    let cycleProgressPercent = 100;
    if (lastClaimDate && !timeLeft.isEligible) {
        const startMs = new Date(lastClaimDate).getTime();
        const endMs = new Date(targetDate).getTime();
        const totalDuration = endMs - startMs;
        if (totalDuration > 0) {
            const elapsed = Date.now() - startMs;
            cycleProgressPercent = Math.min(100, Math.max(0, Math.round((elapsed / totalDuration) * 100)));
        }
    }

    if (timeLeft.isEligible) {
        if (compact) {
            return (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
                    Eligible Now
                </span>
            );
        }

        return (
            <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-xl p-3 text-center">
                <div className="flex items-center justify-center gap-2 text-emerald-400 font-semibold text-sm mb-1">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping"></span>
                    <span>✨ Eligible for Next Annual Claim</span>
                </div>
                <p className="text-xs text-emerald-300/80">
                    This plant has completed its 365-day growth cycle. You can now verify its updated growth!
                </p>
            </div>
        );
    }

    if (compact) {
        return (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-amber-500/10 text-amber-300 border border-amber-500/20" title={`Locked until ${new Date(targetDate).toLocaleDateString()}`}>
                <span>🔒</span>
                <span>{timeLeft.days}d {timeLeft.hours}h {timeLeft.minutes}m</span>
            </span>
        );
    }

    return (
        <div className="bg-slate-900/80 border border-slate-700/60 rounded-xl p-4 shadow-inner">
            <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
                <span className="flex items-center gap-1.5 text-amber-400 font-medium">
                    <span>🔒</span> 365-Day Claim Cycle Lock
                </span>
                <span>{timeLeft.days} days remaining</span>
            </div>

            {/* Countdown Grid */}
            <div className="grid grid-cols-4 gap-2 mb-3 text-center">
                <div className="bg-slate-800/80 rounded-lg p-2 border border-slate-700/40">
                    <div className="text-xl font-bold text-white font-mono">{timeLeft.days}</div>
                    <div className="text-[10px] text-slate-400 uppercase tracking-wider">Days</div>
                </div>
                <div className="bg-slate-800/80 rounded-lg p-2 border border-slate-700/40">
                    <div className="text-xl font-bold text-white font-mono">{String(timeLeft.hours).padStart(2, '0')}</div>
                    <div className="text-[10px] text-slate-400 uppercase tracking-wider">Hours</div>
                </div>
                <div className="bg-slate-800/80 rounded-lg p-2 border border-slate-700/40">
                    <div className="text-xl font-bold text-white font-mono">{String(timeLeft.minutes).padStart(2, '0')}</div>
                    <div className="text-[10px] text-slate-400 uppercase tracking-wider">Mins</div>
                </div>
                <div className="bg-slate-800/80 rounded-lg p-2 border border-slate-700/40">
                    <div className="text-xl font-bold text-emerald-400 font-mono">{String(timeLeft.seconds).padStart(2, '0')}</div>
                    <div className="text-[10px] text-slate-400 uppercase tracking-wider">Secs</div>
                </div>
            </div>

            {/* Progress Bar through 365-day cycle */}
            {lastClaimDate && (
                <div>
                    <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                        <span>Cycle Growth Progress</span>
                        <span>{cycleProgressPercent}%</span>
                    </div>
                    <div className="w-full bg-slate-800 rounded-full h-1.5 overflow-hidden">
                        <div
                            className="bg-gradient-to-r from-amber-500 to-emerald-500 h-1.5 rounded-full transition-all duration-500"
                            style={{ width: `${cycleProgressPercent}%` }}
                        ></div>
                    </div>
                </div>
            )}

            <p className="text-[11px] text-slate-500 mt-2 text-center">
                Backend unlocks at {new Date(targetDate).toLocaleString()}
            </p>
        </div>
    );
}
