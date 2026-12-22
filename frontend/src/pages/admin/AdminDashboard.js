import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Link } from 'react-router-dom';
import { Users, CheckCircle, XCircle, TrendingUp, Plus, Clock } from 'lucide-react';
import { apiFetch, getApiRoot } from '@/lib/api';
import { displayName } from '@/lib/candidateName';

// All numbers come from the stored interviews (GET /api/interview/stats). Nothing is invented.

const relativeTime = (value) => {
  const time = new Date(value).getTime();
  if (!Number.isFinite(time)) return '—';
  const minutes = Math.max(0, Math.round((Date.now() - time) / 60000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
};

const decisionBadge = (decision) => {
  switch (decision) {
    case 'Shortlisted':
      return 'bg-green-500/15 text-green-300 border-green-500/40';
    case 'Maybe':
      return 'bg-yellow-500/15 text-yellow-300 border-yellow-500/40';
    case 'Rejected':
      return 'bg-red-500/15 text-red-300 border-red-500/40';
    case 'Disqualified':
      return 'bg-red-900/40 text-red-200 border-red-700/60';
    default:
      return 'bg-gray-500/15 text-gray-300 border-gray-500/40';
  }
};

const AdminDashboard = () => {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const response = await apiFetch(`${getApiRoot()}/interview/stats`);
        const body = await response.json();
        if (!response.ok) throw new Error(body.detail || 'Could not load interview stats.');
        if (active) setData(body);
      } catch (err) {
        if (active) setError(err.message || 'Could not load interview stats.');
      }
    })();
    return () => { active = false; };
  }, []);

  const decisions = data?.by_decision || {};
  const stats = [
    { label: 'Total Interviews', value: data ? String(data.total ?? 0) : '…', icon: Users, color: 'from-purple-600 to-purple-400' },
    { label: 'Shortlisted', value: data ? String(decisions.Shortlisted ?? 0) : '…', icon: CheckCircle, color: 'from-green-600 to-green-400' },
    { label: 'Rejected', value: data ? String(decisions.Rejected ?? 0) : '…', icon: XCircle, color: 'from-red-600 to-red-400' },
    {
      label: 'Avg Score (out of 10)',
      value: data ? (data.average_final_score == null ? '—' : String(data.average_final_score)) : '…',
      icon: TrendingUp,
      color: 'from-orange-600 to-orange-400',
    },
  ];
  const extra = data
    ? [
      ['Maybe', decisions.Maybe ?? 0],
      ['Disqualified', decisions.Disqualified ?? 0],
      ['In progress', data.by_status?.in_progress ?? 0],
      ['Ended early', data.by_status?.incomplete ?? 0],
    ]
    : [];
  const recent = data?.recent || [];

  return (
    <div className="space-y-8" data-testid="admin-dashboard">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-4xl font-bold text-white mb-2" style={{ fontFamily: 'Bebas Neue' }}>
            Admin Dashboard
          </h1>
          <p className="text-gray-400">Manage interviews and track candidate performance</p>
        </div>
        <Link to="/admin/create-session">
          <motion.button
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.95 }}
            className="flex items-center space-x-2 px-6 py-3 bg-gradient-to-r from-purple-600 to-blue-500 text-white rounded-xl font-bold shadow-lg hover:shadow-purple-500/50 transition-all"
            data-testid="create-session-btn"
          >
            <Plus className="w-5 h-5" />
            <span>Create Interview Session</span>
          </motion.button>
        </Link>
      </div>

      {error && (
        <p role="alert" className="text-sm text-red-300 bg-red-500/10 border border-red-500/40 rounded-xl px-4 py-3">
          {error}
        </p>
      )}

      {/* Stats Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        {stats.map((stat, index) => {
          const Icon = stat.icon;
          return (
            <motion.div
              key={stat.label}
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: index * 0.1 }}
              whileHover={{ y: -5 }}
              className="bg-gray-800/50 backdrop-blur-xl border border-gray-700 rounded-2xl p-6 hover:border-purple-500/50 transition-all"
              data-testid={`stat-card-${index}`}
            >
              <div className="flex items-center justify-between mb-4">
                <div className={`p-3 rounded-xl bg-gradient-to-br ${stat.color}`}>
                  <Icon className="w-6 h-6 text-white" />
                </div>
              </div>
              <h3 className="text-3xl font-bold text-white mb-1" style={{ fontFamily: 'Bebas Neue' }}>
                {stat.value}
              </h3>
              <p className="text-gray-400 text-sm">{stat.label}</p>
            </motion.div>
          );
        })}
      </div>

      {extra.length > 0 && (
        <div className="flex flex-wrap gap-3">
          {extra.map(([label, value]) => (
            <span key={label} className="px-4 py-2 rounded-full bg-gray-800/60 border border-gray-700 text-sm text-gray-300">
              {label}: <span className="font-bold text-white">{value}</span>
            </span>
          ))}
        </div>
      )}

      {/* Recent Activity */}
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.4 }}
        className="bg-gray-800/50 backdrop-blur-xl border border-gray-700 rounded-2xl p-6"
      >
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-2xl font-bold text-white" style={{ fontFamily: 'Bebas Neue' }}>
            Recent Activity
          </h2>
          <Link to="/admin/results" className="text-purple-400 hover:text-purple-300 font-medium text-sm">
            View All →
          </Link>
        </div>

        {!data && !error && <p className="text-gray-400 text-sm">Loading interviews…</p>}
        {data && recent.length === 0 && <p className="text-gray-400 text-sm">No interviews yet.</p>}

        <div className="space-y-4">
          {recent.map((activity) => {
            const name = displayName(activity);
            const inProgress = activity.status === 'in_progress';
            return (
              <motion.div
                key={activity.id}
                whileHover={{ x: 5 }}
                className="flex items-center justify-between p-4 bg-gray-900/50 rounded-xl border border-gray-700/50 hover:border-purple-500/50 transition-all"
              >
                <div className="flex items-center space-x-4">
                  <div className="w-10 h-10 rounded-full bg-gradient-to-br from-purple-600 to-blue-500 flex items-center justify-center">
                    <span className="text-white font-bold">{name[0]?.toUpperCase() || '?'}</span>
                  </div>
                  <div>
                    <p className="text-white font-bold">{name}</p>
                    <p className="text-gray-400 text-sm">{activity.role || '—'}</p>
                  </div>
                </div>
                <div className="flex items-center space-x-6">
                  {inProgress ? (
                    <div className="flex items-center space-x-2">
                      <div className="w-2 h-2 bg-green-500 rounded-full animate-pulse" />
                      <span className="text-green-400 text-sm font-medium">In Progress</span>
                    </div>
                  ) : (
                    <>
                      <span className={`px-3 py-1 rounded-full text-xs font-bold border ${decisionBadge(activity.decision)}`}>
                        {activity.decision || 'Ended'}
                      </span>
                      <div className="text-center">
                        <p className="text-2xl font-bold text-white" style={{ fontFamily: 'Bebas Neue' }}>
                          {activity.final_score ?? '—'}
                        </p>
                        <p className="text-gray-400 text-xs">Score / 10</p>
                      </div>
                    </>
                  )}
                  <div className="flex items-center space-x-2 text-gray-400">
                    <Clock className="w-4 h-4" />
                    <span className="text-sm">{relativeTime(activity.updated_at || activity.created_at)}</span>
                  </div>
                </div>
              </motion.div>
            );
          })}
        </div>
      </motion.div>
    </div>
  );
};

export default AdminDashboard;
