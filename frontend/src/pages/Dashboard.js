import React, { useCallback, useEffect, useState } from 'react';
import api, { getErrorMessage } from '../api';
import Icon from '../components/Icon';
import { Alert, Badge, Card, EmptyState, PageHeader, Spinner, StatCard } from '../components/ui';
import {
  formatDate,
  formatTime,
  percentageTone,
  sessionStatusLabel,
} from '../utils';

export default function Dashboard({ navigate, openLive }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const [current, students, classes, subjects, sessions] = await Promise.all([
        api.get('/sessions/current'),
        api.get('/students?status=active'),
        api.get('/classes'),
        api.get('/subjects'),
        api.get('/sessions?status=completed&limit=5'),
      ]);
      setData({
        current: current.data,
        students: students.data.students,
        classes: classes.data.classes,
        subjects: subjects.data.subjects,
        sessions: sessions.data.sessions,
      });
      setError('');
    } catch (err) {
      setError(getErrorMessage(err, 'Could not load the dashboard'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  if (loading) return <Spinner label="Loading dashboard..." />;

  const students = data?.students || [];
  const registered = students.filter((student) => student.face_registered && student.consent_given).length;
  const current = data?.current?.session;
  const sessions = data?.sessions || [];

  return (
    <div>
      <PageHeader
        title="Dashboard"
        subtitle={new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
        actions={!current && (
          <button type="button" className="btn btn-primary btn-lg" onClick={() => navigate('attendance')}>
            <Icon name="play" size={16} /> Start attendance
          </button>
        )}
      />

      {error && <Alert type="error" onClose={() => setError('')}>{error}</Alert>}

      {current && (
        <div className="current-session-banner">
          <div className="current-session-main">
            <span className={`status-dot status-${current.status}`} />
            <div>
              <div className="eyebrow">Open attendance session</div>
              <h2>{current.subject_name} <span className="muted">· {current.class_name}</span></h2>
              <p>
                {sessionStatusLabel(current.status)} · Started {current.started_at ? formatTime(current.started_at.slice(11, 19)) : '—'} ·
                {' '}{current.present_count} present, {current.pending_count} pending
              </p>
            </div>
          </div>
          <button type="button" className="btn btn-primary" onClick={() => openLive(current.session_id)}>
            View session <Icon name="live" size={17} />
          </button>
        </div>
      )}

      <div className="stats-grid">
        <StatCard label="Active students" value={students.length} />
        <StatCard label="Faces registered" value={registered} />
        <StatCard label="Classes" value={data?.classes?.length || 0} />
        <StatCard label="Subjects" value={data?.subjects?.length || 0} />
      </div>

      <div className="dashboard-grid">
        <Card padded={false}
          title="Recent attendance"
          actions={<button type="button" className="btn btn-secondary btn-sm" onClick={() => navigate('history')}>View all</button>}
        >
          {sessions.length === 0 ? (
            <EmptyState
              icon="history"
              title="No completed sessions yet"
              message="Completed sessions will appear here."
            />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Subject</th>
                    <th>Class</th>
                    <th>Present</th>
                    <th>Attendance</th>
                  </tr>
                </thead>
                <tbody>
                  {sessions.map((session) => (
                    <tr key={session.session_id}>
                      <td>
                        <div className="cell-main">{formatDate(session.session_date)}</div>
                        <div className="cell-sub">{session.started_at ? formatTime(session.started_at.slice(11, 19)) : '—'}</div>
                      </td>
                      <td>
                        <div className="cell-main">{session.subject_name}</div>
                        <div className="cell-sub">{session.subject_code}<span className="mobile-class"> · {session.class_name}</span></div>
                      </td>
                      <td>{session.class_name}</td>
                      <td>{session.present_count} / {session.total_students}</td>
                      <td>
                        <Badge tone={percentageTone(session.attendance_percentage)}>{session.attendance_percentage}%</Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

      </div>
    </div>
  );
}
