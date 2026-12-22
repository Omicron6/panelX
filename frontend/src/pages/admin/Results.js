import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Search, Eye, FileText, ArrowLeft } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { apiFetch } from '@/lib/api';
import { displayName } from '@/lib/candidateName';

const apiBase = (process.env.REACT_APP_API_URL || 'http://localhost:8001').replace(/\/$/, '');
const apiRoot = `${apiBase}/api`;
// Only questions that were actually put to the candidate (or answered) belong to the interview.
// Questions pre-generated but never asked are not counted.
const askedQuestions = (session) => {
  const answeredIds = new Set((session?.evaluations || []).map((e) => e.question_id));
  return (session?.questions || []).filter((q) => q.asked === true || answeredIds.has(q.id));
};

// Total = the interview's question count; old sessions without settings fall back to asked questions.
const questionTotal = (session) => {
  const answered = (session?.evaluations || []).length;
  const configured = Number(session?.settings?.question_count) || 0;
  return Math.max(configured || askedQuestions(session).length, answered);
};
const formatDuration = (start, end) => {
  const elapsed = new Date(end).getTime() - new Date(start).getTime();
  if (!Number.isFinite(elapsed) || elapsed < 0) return '—';
  const minutes = Math.floor(elapsed / 60000);
  const seconds = Math.floor((elapsed % 60000) / 1000);
  return `${minutes}m ${seconds}s`;
};

const Results = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const [searchTerm, setSearchTerm] = useState('');
  const [sessions, setSessions] = useState([]);
  const [selectedSession, setSelectedSession] = useState(null);
  const [error, setError] = useState('');
  const [loadingReport, setLoadingReport] = useState(false);
  const reportRef = useRef(null);
  const scrollOnLoadRef = useRef(false);

  // The list is loaded once; clicking "Report" only loads that one session.
  useEffect(() => {
    const load = async () => {
      try {
        const sessionResponse = await apiFetch(`${apiRoot}/interview/sessions?limit=100`);
        const sessionData = await sessionResponse.json();
        if (!sessionResponse.ok) {
          throw new Error(sessionData.detail || 'Unable to fetch sessions');
        }
        setSessions((sessionData.sessions || []).filter((session) =>
          session.status === 'completed'
          && session.final_decision
          && session.final_decision.decision !== 'Incomplete',
        ));
      } catch (err) {
        setError(err.message || 'Failed to load results data.');
      }
    };
    load();
  }, []);

  const requestedId = searchParams.get('session');
  // The page opens on the list of all reports; a report is shown only after clicking it (?session=id).
  const activeId = requestedId && sessions.some((session) => session.id === requestedId) ? requestedId : null;

  useEffect(() => {
    if (!activeId) {
      setSelectedSession(null);
      return undefined;
    }
    let active = true;
    (async () => {
      setLoadingReport(true);
      try {
        const detailsResponse = await apiFetch(`${apiRoot}/interview/session/${activeId}`);
        const detailsData = await detailsResponse.json();
        if (!detailsResponse.ok) {
          throw new Error(detailsData.detail || 'Unable to fetch selected session');
        }
        if (active) setSelectedSession(detailsData);
      } catch (err) {
        if (active) setError(err.message || 'Failed to load the report.');
      } finally {
        if (active) setLoadingReport(false);
      }
    })();
    return () => { active = false; };
  }, [activeId]);

  // When a report opens, start at its top.
  useEffect(() => {
    if (scrollOnLoadRef.current && selectedSession && reportRef.current) {
      scrollOnLoadRef.current = false;
      reportRef.current.scrollIntoView({ behavior: 'auto', block: 'start' });
    }
  }, [selectedSession]);

  const openReport = (sessionId) => {
    scrollOnLoadRef.current = true;
    setSearchParams({ session: sessionId }); // adds a history entry, so the browser Back button returns to the list
  };

  const backToList = () => {
    if (window.history.state && window.history.state.idx > 0) navigate(-1);
    else setSearchParams({});
  };

  const candidates = useMemo(() => {
    return sessions.map((session) => {
      const evals = session.evaluations || [];
      const overallScore = evals.length
        ? Math.round((evals.reduce((sum, item) => sum + (item.score || 0), 0) / evals.length) * 10) / 10
        : 0;

      const proctoring = session.proctoring || {};
      const decision = session.final_decision || {};
      const status = decision.decision || 'Completed';


      return {
        id: session.id,
        name: displayName(session),
        jobDescription: session.context?.job_description || session.context?.role || '—',
        score: decision.final_score ?? overallScore,
        status,
        terminated: Boolean(session.final_decision?.disqualified),
        violationCount: proctoring.violation_count || session.final_decision?.violation_count || 0,
        terminationReason: proctoring.reason || session.final_decision?.termination_reason || '',
        date: session.created_at ? new Date(session.created_at).toLocaleDateString() : '-',
        technical: overallScore,
        behavioral: session.behavior_analysis?.behavior_score ?? null,
        answeredCount: evals.length,
        questionCount: questionTotal(session),
      };
    });
  }, [sessions]);

  const filteredCandidates = useMemo(
    () =>
      candidates.filter((c) =>
        [c.name, c.jobDescription, c.id].join(' ').toLowerCase().includes(searchTerm.toLowerCase()),
      ),
    [candidates, searchTerm],
  );

  const reportEvaluations = selectedSession?.evaluations || [];
  const reportQuestions = askedQuestions(selectedSession);
  const reportDecision = selectedSession?.final_decision || {};
  const reportBehavior = selectedSession?.behavior_analysis || {};
  const answerAverage = reportEvaluations.length
    ? Math.round((reportEvaluations.reduce((total, evaluation) => total + (Number(evaluation.score) || 0), 0) / reportEvaluations.length) * 10) / 10
    : null;
  const reportCandidateName = selectedSession ? displayName(selectedSession) : '';

  const getStatusColor = (status) => {
    const value = status.toLowerCase();
    if (value.includes('disqualified') || value.includes('terminated')) {
      return 'bg-red-600/30 text-red-300 border-red-500/70';
    }
    if (value.includes('shortlisted') || value.includes('selected')) {
      return 'bg-green-500/20 text-green-400 border-green-500/50';
    }
    if (value.includes('review') || value.includes('progress') || value.includes('maybe')) {
      return 'bg-yellow-500/20 text-yellow-400 border-yellow-500/50';
    }
    if (value.includes('reject') || value.includes('not')) {
      return 'bg-red-500/20 text-red-400 border-red-500/50';
    }
    return 'bg-gray-500/20 text-gray-400 border-gray-500/50';
  };

  return (
    <div className="space-y-6" data-testid="results-page">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-4xl font-bold text-white mb-2" style={{ fontFamily: 'Bebas Neue' }}>
            Completed Candidate Reports
          </h1>
          <p className="text-gray-400">Final scores, interview metrics, and answer-by-answer evaluations for completed interviews.</p>
        </div>
      </div>

      {activeId && (
        <button
          type="button"
          onClick={backToList}
          className="inline-flex items-center gap-2 rounded-lg border border-gray-700 bg-gray-800/60 px-4 py-2 text-sm font-semibold text-white hover:border-purple-500"
        >
          <ArrowLeft className="h-4 w-4" /> Back to all reports
        </button>
      )}

      {activeId && (loadingReport || selectedSession?.id !== activeId) && (
        <p className="text-sm text-purple-300">Loading report…</p>
      )}

      {activeId && selectedSession && selectedSession.id === activeId ? (
        <motion.section
          ref={reportRef}
          key={selectedSession.id}
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="space-y-6 bg-gray-800/50 backdrop-blur-xl border border-gray-700 rounded-2xl p-6"
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-sm uppercase tracking-widest text-purple-300">Final Interview Report</p>
              <h2 className="mt-1 text-3xl font-bold text-white" style={{ fontFamily: 'Bebas Neue' }}>
                {reportCandidateName || 'Candidate'}
              </h2>
              <p className="mt-1 text-sm text-gray-300">
                {selectedSession.context?.role || 'Role not specified'} · {selectedSession.created_at ? new Date(selectedSession.created_at).toLocaleString() : 'Date unavailable'}
              </p>
            </div>
            <span className={`rounded-full border px-4 py-2 text-sm font-bold ${getStatusColor(reportDecision.decision || 'Completed')}`}>
              {reportDecision.decision || 'Completed'}
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[
              { label: 'Final Score', value: `${reportDecision.final_score ?? answerAverage ?? '—'}${reportDecision.final_score != null || answerAverage != null ? ' / 10' : ''}` },
              { label: 'Answer Average', value: answerAverage == null ? '—' : `${answerAverage} / 10` },
              { label: 'Behavior Score', value: reportBehavior.behavior_score == null ? '—' : `${reportBehavior.behavior_score} / 10` },
              { label: 'Questions Answered', value: `${reportEvaluations.length} / ${questionTotal(selectedSession)}` },
            ].map((stat) => (
              <div key={stat.label} className="rounded-xl border border-gray-700 bg-gray-900/60 p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-gray-400">{stat.label}</p>
                <p className="mt-2 text-2xl font-bold text-white">{stat.value}</p>
              </div>
            ))}
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-gray-700 bg-gray-900/40 p-5">
              <h3 className="font-bold text-white">Decision Summary</h3>
              <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-gray-300">
                {reportDecision.summary || reportDecision.feedback || 'No written decision summary was saved.'}
              </p>
              {reportDecision.speech_flags && (
                <p className="mt-3 text-xs text-gray-400">
                  <span className="uppercase tracking-wide">Speech flags (not scored): </span>
                  {Object.keys(reportDecision.speech_flags).length
                    ? Object.entries(reportDecision.speech_flags)
                      .map(([flag, count]) => `${flag.replace(/_/g, ' ')} (${count})`)
                      .join(', ')
                    : 'none'}
                </p>
              )}
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <div>
                  <p className="text-xs uppercase tracking-wide text-gray-400">Strengths</p>
                  <ul className="mt-2 list-inside list-disc space-y-1 text-sm text-gray-200">
                    {(reportDecision.strengths || []).length
                      ? reportDecision.strengths.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)
                      : <li>Not recorded</li>}
                  </ul>
                </div>
                <div>
                  <p className="text-xs uppercase tracking-wide text-gray-400">Areas to Improve</p>
                  <ul className="mt-2 list-inside list-disc space-y-1 text-sm text-gray-200">
                    {(reportDecision.improvements || reportDecision.weaknesses || []).length
                      ? (reportDecision.improvements || reportDecision.weaknesses).map((item, index) => <li key={`${item}-${index}`}>{item}</li>)
                      : <li>Not recorded</li>}
                  </ul>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-gray-700 bg-gray-900/40 p-5">
              <h3 className="font-bold text-white">Interview Metrics</h3>
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                <dt className="text-gray-400">Duration</dt><dd className="text-right text-gray-100">{formatDuration(selectedSession.created_at, selectedSession.updated_at)}</dd>
                <dt className="text-gray-400">Interview type</dt><dd className="text-right capitalize text-gray-100">{selectedSession.context?.interview_type || '—'}</dd>
                <dt className="text-gray-400">Company type</dt><dd className="text-right capitalize text-gray-100">{selectedSession.context?.company_type || '—'}</dd>
                <dt className="text-gray-400">Eye contact</dt><dd className="text-right text-gray-100">{reportBehavior.eye_contact == null ? '—' : `${Math.round(reportBehavior.eye_contact * 100)}%`}</dd>
                <dt className="text-gray-400">Attention</dt><dd className="text-right text-gray-100">{reportBehavior.attention_score == null ? '—' : `${Math.round(reportBehavior.attention_score * 100)}%`}</dd>
                <dt className="text-gray-400">Proctor warnings</dt><dd className="text-right text-gray-100">{selectedSession.proctoring?.violation_count ?? reportDecision.violation_count ?? 0}</dd>
                <dt className="text-gray-400">Score weights</dt><dd className="text-right text-gray-100">Technical {reportDecision.weights?.technical || '—'} · Behavior {reportDecision.weights?.behavior || '—'}</dd>
              </dl>
              <div className="mt-4 border-t border-gray-700 pt-4">
                <p className="text-xs uppercase tracking-wide text-gray-400">Required skills</p>
                <p className="mt-2 text-sm text-gray-200">
                  {(selectedSession.context?.skills_required || []).join(', ') || 'Not recorded'}
                </p>
              </div>
              <div className="mt-4 border-t border-gray-700 pt-4">
                <p className="text-xs uppercase tracking-wide text-gray-400">Job description</p>
                <p className="mt-2 max-h-32 overflow-y-auto whitespace-pre-wrap text-sm leading-6 text-gray-200">
                  {selectedSession.context?.job_description || 'Not recorded'}
                </p>
              </div>
              {(reportBehavior.remarks || []).length ? (
                <div className="mt-4 border-t border-gray-700 pt-4">
                  <p className="text-xs uppercase tracking-wide text-gray-400">Behavior observations</p>
                  <ul className="mt-2 list-inside list-disc space-y-1 text-sm text-gray-200">
                    {reportBehavior.remarks.map((remark, index) => <li key={`${remark}-${index}`}>{remark}</li>)}
                  </ul>
                </div>
              ) : null}
            </div>
          </div>

          <div>
            <div className="mb-3 flex items-center gap-2">
              <FileText className="h-5 w-5 text-purple-300" />
              <h3 className="text-xl font-bold text-white">Question-by-Question Review</h3>
            </div>
            {!reportQuestions.length ? (
              <p className="rounded-xl border border-gray-700 p-4 text-gray-300">No questions were saved for this interview.</p>
            ) : (
              <div className="space-y-3">
                {reportQuestions.map((question, index) => {
                  const evaluation = reportEvaluations.find((item) => item.question_id === question.id);
                  return (
                    <article key={question.id || index} className="rounded-xl border border-gray-700 bg-gray-900/40 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-semibold text-white">{index + 1}. {question.question || question.text || 'Question'}</p>
                        <span className="rounded-md bg-purple-500/15 px-2 py-1 text-sm font-bold text-purple-200">
                          {evaluation?.score == null ? 'Not answered' : `${evaluation.score} / 10`}
                        </span>
                      </div>
                      {evaluation ? (
                        <div className="mt-3 grid gap-3 md:grid-cols-3">
                          <div><p className="text-xs font-semibold uppercase text-emerald-300">Strengths</p><p className="mt-1 text-sm text-gray-300">{(evaluation.strengths || []).join(', ') || '—'}</p></div>
                          <div><p className="text-xs font-semibold uppercase text-orange-300">Missing points</p><p className="mt-1 text-sm text-gray-300">{(evaluation.missing_points || evaluation.weaknesses || []).join(', ') || '—'}</p></div>
                          <div><p className="text-xs font-semibold uppercase text-blue-300">Feedback</p><p className="mt-1 text-sm text-gray-300">{evaluation.feedback || '—'}</p></div>
                        </div>
                      ) : null}
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </motion.section>
      ) : null}

      {error ? <p className="text-red-400">{error}</p> : null}

      {!activeId && (<>
      <div className="flex items-center space-x-4">
        <div className="flex-1 relative">
          <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" />
          <input
            type="text"
            placeholder="Search sessions..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-12 pr-4 py-3 bg-gray-800/50 border border-gray-700 rounded-xl text-white placeholder-gray-500 focus:border-purple-500 focus:ring-2 focus:ring-purple-500/20 outline-none transition-all"
            data-testid="search-input"
          />
        </div>
      </div>

      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="bg-gray-800/50 backdrop-blur-xl border border-gray-700 rounded-2xl overflow-hidden"
      >
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-gray-700">
                <th className="text-left p-4 text-gray-400 font-bold text-sm">Candidate</th>
                <th className="text-left p-4 text-gray-400 font-bold text-sm">Job Description</th>
                <th className="text-center p-4 text-gray-400 font-bold text-sm">Final Score</th>
                <th className="text-center p-4 text-gray-400 font-bold text-sm">Behavior</th>
                <th className="text-center p-4 text-gray-400 font-bold text-sm">Answered / Total</th>
                <th className="text-center p-4 text-gray-400 font-bold text-sm">Status</th>
                <th className="text-center p-4 text-gray-400 font-bold text-sm">Date</th>
                <th className="text-center p-4 text-gray-400 font-bold text-sm">Actions</th>
              </tr>
            </thead>
            <tbody>
              {!filteredCandidates.length ? (
                <tr>
                  <td colSpan="8" className="p-8 text-center text-gray-300">
                    {sessions.length ? 'No completed interviews match this search.' : 'No completed interviews are available yet.'}
                  </td>
                </tr>
              ) : null}
              {filteredCandidates.map((candidate, index) => (
                <motion.tr
                  key={candidate.id}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ delay: index * 0.03 }}
                  className="border-b border-gray-700/50 hover:bg-gray-700/30 transition-all"
                  data-testid={`candidate-row-${candidate.id}`}
                >
                  <td className="p-4">
                    <span className="text-white font-bold">{candidate.name}</span>
                  </td>
                  <td className="p-4 text-gray-300 max-w-md">
                    <span
                      className="block max-h-32 overflow-y-auto whitespace-normal break-words pr-2 text-sm"
                      title={candidate.jobDescription}
                    >
                      {candidate.jobDescription}
                    </span>
                  </td>
                  <td className="p-4 text-center text-gray-300">{candidate.score} / 10</td>
                  <td className="p-4 text-center text-gray-300">{candidate.behavioral == null ? '—' : `${candidate.behavioral} / 10`}</td>
                  <td className="p-4 text-center text-gray-300">{candidate.answeredCount} / {candidate.questionCount}</td>
                  <td className="p-4">
                    <div className="flex flex-col items-center gap-1">
                      <span className={`px-3 py-1 rounded-full text-xs font-bold border ${getStatusColor(candidate.status)}`}>
                        {candidate.terminated ? '⚠ Disqualified' : candidate.status}
                      </span>
                      {candidate.terminated && (
                        <span className="text-[10px] text-red-300/80">
                          Cheating: {candidate.violationCount} warning{candidate.violationCount === 1 ? '' : 's'}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="p-4 text-center text-gray-400 text-sm">{candidate.date}</td>
                  <td className="p-4">
                    <div className="flex justify-center">
                      <motion.button
                        type="button"
                        onClick={() => openReport(candidate.id)}
                        whileHover={{ scale: 1.05 }}
                        whileTap={{ scale: 0.95 }}
                        className="inline-flex items-center gap-2 rounded-lg bg-purple-600 px-3 py-2 text-sm font-semibold text-white transition-all hover:bg-purple-700"
                        title="View final interview report"
                      >
                        <Eye className="h-4 w-4" /> Report
                      </motion.button>
                    </div>
                  </td>
                </motion.tr>
              ))}
            </tbody>
          </table>
        </div>
      </motion.div>
      </>)}
    </div>
  );
};

export default Results;
