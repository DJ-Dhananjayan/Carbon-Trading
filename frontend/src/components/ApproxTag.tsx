interface ApproxTagProps {
    reason?: string;
    label?: string;
    className?: string;
}

export default function ApproxTag({
    reason = 'Approximated value derived from simulated ML and allometric estimation models for demonstration.',
    label = '~approx',
    className = '',
}: ApproxTagProps) {
    return (
        <span
            title={reason}
            className={`inline-flex items-center ml-1.5 px-1.5 py-0.5 rounded text-[9px] font-medium lowercase tracking-wide bg-amber-500/10 text-amber-300/90 border border-amber-500/25 align-middle whitespace-nowrap cursor-help ${className}`}
        >
            {label}
        </span>
    );
}
