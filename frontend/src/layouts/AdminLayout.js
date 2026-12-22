import React, { useState } from 'react';
import { Link, useLocation, Outlet, useNavigate, Navigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { LayoutDashboard, Plus, FolderOpen, BarChart3, ListChecks, LogOut, Menu, X } from 'lucide-react';
import { useThemeMode, ThemeToggle, SIDEBAR_ICON_BUTTON } from '@/lib/theme';

const AdminLayout = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const { isLight, toggle } = useThemeMode();

  if (!localStorage.getItem('auth_token') || localStorage.getItem('user_type') !== 'admin') {
    return <Navigate to="/login" replace />;
  }

  const navigation = [
    { name: 'Dashboard', path: '/admin/dashboard', icon: LayoutDashboard },
    { name: 'Create Session', path: '/admin/create-session', icon: Plus },
    { name: 'Sessions', path: '/admin/sessions', icon: FolderOpen },
    { name: 'Generated Questions', path: '/admin/generated-questions', icon: ListChecks },
    { name: 'Results', path: '/admin/results', icon: BarChart3 },
  ];

  return (
    <div className={`${isLight ? 'app-light' : 'app-dark'} flex h-screen bg-gradient-to-br from-[#0b0b14] via-[#1a1033] to-[#0b0b14]`} data-testid="admin-layout">
      {/* Sidebar */}
      <motion.aside
        initial={{ x: -300 }}
        animate={{ x: sidebarOpen ? 0 : -300 }}
        className="fixed lg:relative w-64 h-full bg-gray-900/50 backdrop-blur-xl border-r border-gray-800 z-50"
      >
        <div className="p-6">
          {/* Logo */}
          <Link to="/" className="flex items-center space-x-3 mb-10">
            <img
              src="https://customer-assets.emergentagent.com/job_hi-hub-7/artifacts/bcdp0q1j_panelX_logo.png"
              alt="PanelX"
              className="h-10 w-10"
            />
            <span className="text-2xl font-bold text-white" style={{ fontFamily: 'Bebas Neue' }}>
              PANELX
            </span>
          </Link>

          {/* Navigation */}
          <nav className="space-y-2">
            {navigation.map((item) => {
              const Icon = item.icon;
              const isActive = location.pathname === item.path;
              return (
                <Link
                  key={item.path}
                  to={item.path}
                  className={`flex items-center space-x-3 px-4 py-3 rounded-xl transition-all ${
                    isActive
                      ? 'bg-gradient-to-r from-purple-600 to-blue-500 text-white shadow-lg'
                      : 'text-gray-400 hover:text-white hover:bg-gray-800/50'
                  }`}
                  data-testid={`nav-${item.name.toLowerCase().replace(' ', '-')}`}
                >
                  <Icon className="w-5 h-5" />
                  <span className="font-medium">{item.name}</span>
                </Link>
              );
            })}
          </nav>
        </div>

        {/* Bottom User Section */}
        <div className="absolute bottom-0 left-0 right-0 p-6 border-t border-gray-800">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-white font-bold text-sm truncate">{localStorage.getItem('user_email')?.split('@')[0] || 'Admin'}</p>
              <p className="text-gray-400 text-xs truncate">{localStorage.getItem('user_email') || 'admin@panelx.com'}</p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
            <ThemeToggle isLight={isLight} onToggle={toggle} />
            <button
              onClick={() => {
                localStorage.removeItem('auth_token');
                localStorage.removeItem('user_type');
                localStorage.removeItem('user_email');
                navigate('/login');
              }}
              title="Log out"
              aria-label="Log out"
              data-testid="logout-btn"
              className={`${SIDEBAR_ICON_BUTTON} border-gray-700 text-gray-300 hover:text-red-300 hover:border-red-400/60`}
            >
              <LogOut className="w-[18px] h-[18px]" />
            </button>
            </div>
          </div>
        </div>
      </motion.aside>

      {/* Mobile Menu Toggle */}
      <button
        onClick={() => setSidebarOpen(!sidebarOpen)}
        className="lg:hidden fixed top-4 left-4 z-50 p-2 bg-gray-900 rounded-lg text-white"
      >
        {sidebarOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
      </button>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto">
        <div className="p-8">
          <Outlet />
        </div>
      </main>
    </div>
  );
};

export default AdminLayout;
