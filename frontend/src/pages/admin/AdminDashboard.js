import React, { useMemo } from 'react';
import { motion } from 'framer-motion';
import { Link } from 'react-router-dom';
import { Users, CheckCircle, XCircle, TrendingUp, Plus, Clock } from 'lucide-react';

// Demo data only: the dashboard shows made-up numbers, re-randomised on each visit.
const DEMO_NAMES = [
  'Sarah Johnson', 'Mike Chen', 'Emily Davis', 'James Wilson', 'Lisa Anderson', 'Arjun Mehta',
  'Priya Nair', 'Daniel Kim', 'Sofia Garcia', 'Rahul Verma', 'Hannah Lee', 'Omar Haddad',
];
const DEMO_ROLES = [
  'Senior Developer', 'Frontend Developer', 'Backend Engineer', 'Data Scientist',
  'Product Manager', 'DevOps Engineer', 'QA Engineer', 'UX Designer',
];
const randomInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
const pick = (list) => list[randomInt(0, list.length - 1)];

const buildDemoData = () => {
  const names = [...DEMO_NAMES].sort(() => Math.random() - 0.5).slice(0, 6);
  const recentActivity = names.map((candidate, index) => {
    if (index === names.length - 1) {
      return { candidate, role: pick(DEMO_ROLES), score: null, time: 'In progress', status: 'in-progress' };
    }
    const score = Math.round((Math.random() * 7 + 2.5) * 10) / 10; // 2.5 - 9.5
    return {
      candidate,
      role: pick(DEMO_ROLES),
      score,
      decision: score >= 6 ? 'Shortlisted' : 'Rejected',
      time: `${(index + 1) * randomInt(1, 3)} hours ago`,
      status: 'completed',
    };
  });

  const total = randomInt(180, 320);
  const shortlisted = Math.round(total * (randomInt(28, 42) / 100));
  const rejected = total - shortlisted - randomInt(5, 15);
  const avg = (Math.random() * 2 + 5.5).toFixed(1);
  const stats = [
    { label: 'Total Interviews', value: String(total), icon: Users, color: 'from-purple-600 to-purple-400', change: `+${randomInt(3, 15)}%` },
    { label: 'Shortlisted', value: String(shortlisted), icon: CheckCircle, color: 'from-green-600 to-green-400', change: `+${randomInt(2, 12)}%` },
    { label: 'Rejected', value: String(rejected), icon: XCircle, color: 'from-red-600 to-red-400', change: `+${randomInt(1, 9)}%` },
    { label: 'Avg Score (out of 10)', value: avg, icon: TrendingUp, color: 'from-orange-600 to-orange-400', change: `+${randomInt(1, 5)}%` },
  ];
  return { stats, recentActivity };
};

const AdminDashboard = () => {
  const { stats, recentActivity } = useMemo(buildDemoData, []);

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

      {/* Stats Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        {stats.map((stat, index) => {
          const Icon = stat.icon;
          return (
            <motion.div
              key={index}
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
                <span className="text-green-400 text-sm font-bold">{stat.change}</span>
              </div>
              <h3 className="text-3xl font-bold text-white mb-1" style={{ fontFamily: 'Bebas Neue' }}>
                {stat.value}
              </h3>
              <p className="text-gray-400 text-sm">{stat.label}</p>
            </motion.div>
          );
        })}
      </div>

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

        <div className="space-y-4">
          {recentActivity.map((activity, index) => (
            <motion.div
              key={index}
              whileHover={{ x: 5 }}
              className="flex items-center justify-between p-4 bg-gray-900/50 rounded-xl border border-gray-700/50 hover:border-purple-500/50 transition-all"
            >
              <div className="flex items-center space-x-4">
                <div className="w-10 h-10 rounded-full bg-gradient-to-br from-purple-600 to-blue-500 flex items-center justify-center">
                  <span className="text-white font-bold">{activity.candidate[0]}</span>
                </div>
                <div>
                  <p className="text-white font-bold">{activity.candidate}</p>
                  <p className="text-gray-400 text-sm">{activity.role}</p>
                </div>
              </div>
              <div className="flex items-center space-x-6">
                {activity.status === 'completed' ? (
                  <>
                    <span className={`px-3 py-1 rounded-full text-xs font-bold border ${
                      activity.decision === 'Shortlisted'
                        ? 'bg-green-500/15 text-green-300 border-green-500/40'
                        : 'bg-red-500/15 text-red-300 border-red-500/40'
                    }`}>
                      {activity.decision}
                    </span>
                    <div className="text-center">
                      <p className="text-2xl font-bold text-white" style={{ fontFamily: 'Bebas Neue' }}>
                        {activity.score}
                      </p>
                      <p className="text-gray-400 text-xs">Score / 10</p>
                    </div>
                  </>
                ) : (
                  <div className="flex items-center space-x-2">
                    <div className="w-2 h-2 bg-green-500 rounded-full animate-pulse" />
                    <span className="text-green-400 text-sm font-medium">In Progress</span>
                  </div>
                )}
                <div className="flex items-center space-x-2 text-gray-400">
                  <Clock className="w-4 h-4" />
                  <span className="text-sm">{activity.time}</span>
                </div>
              </div>
            </motion.div>
          ))}
        </div>
      </motion.div>
    </div>
  );
};

export default AdminDashboard;
