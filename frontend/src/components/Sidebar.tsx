import { Link, useNavigate, useLocation } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { RootState, logout } from '../store';

interface SidebarProps {
    role: 'USER' | 'INDUSTRY' | 'GOVERNMENT';
}

const navItems = {
    USER: [
        { path: '/user/dashboard', label: 'Dashboard', icon: '📊' },
        { path: '/user/plants', label: 'Registered Plants', icon: '🪴' },
        { path: '/user/create-credit', label: 'Create Credit', icon: '🌱' },
        { path: '/user/credits', label: 'My Credits', icon: '🏷️' },
        { path: '/user/wallet', label: 'Wallet', icon: '💰' },
    ],
    INDUSTRY: [
        { path: '/industry/dashboard', label: 'Dashboard', icon: '🏭' },
        { path: '/industry/browse', label: 'Browse Credits', icon: '🛒' },
        { path: '/industry/pollution-report', label: 'Pollution Report', icon: '📊' },
    ],
    GOVERNMENT: [
        { path: '/government/dashboard', label: 'Dashboard', icon: '🏛️' },
        { path: '/government/users', label: 'Users', icon: '👥' },
        { path: '/government/credits', label: 'Credits', icon: '📋' },
        { path: '/government/transactions', label: 'Transactions', icon: '📜' },
    ],
};

export default function Sidebar({ role }: SidebarProps) {
    const dispatch = useDispatch();
    const navigate = useNavigate();
    const location = useLocation();
    const user = useSelector((s: RootState) => s.auth.user);

    const handleLogout = () => {
        dispatch(logout());
        navigate('/');
    };

    return (
        <div className="sidebar fixed left-0 top-0 flex flex-col">
            <Link to="/" className="text-xl font-bold mb-1 !text-emerald-400 no-underline px-3">
                🌿 GREEN COINS
            </Link>
            <p className="text-xs text-slate-500 px-4 mb-2">{role} Portal</p>
            <div className="px-4 mb-5">
                <span
                    title="Runs with simulated payments, in-memory ledger, and approximated ML/allometric carbon estimates."
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-amber-500/10 text-amber-300 border border-amber-500/25"
                >
                    <span>🧪</span> Simulation • ~approx data
                </span>
            </div>

            {user && (
                <div className="px-4 mb-6">
                    <p className="text-sm font-medium text-slate-300">{user.name}</p>
                    <p className="text-xs text-slate-500">{user.email}</p>
                </div>
            )}

            <nav className="flex-1 flex flex-col gap-1">
                {navItems[role].map((item) => (
                    <Link
                        key={item.path}
                        to={item.path}
                        className={location.pathname === item.path ? 'active' : ''}
                    >
                        <span>{item.icon}</span>
                        <span>{item.label}</span>
                    </Link>
                ))}
            </nav>

            <button onClick={handleLogout} className="mt-auto text-red-400 hover:!text-red-300 hover:!bg-red-500/10">
                <span>🚪</span>
                <span>Logout</span>
            </button>
        </div>
    );
}
