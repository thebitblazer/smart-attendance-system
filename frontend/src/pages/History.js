import React, { useEffect, useState } from 'react';
import api, { getErrorMessage } from '../api';
import {
  Alert, Badge, Card, EmptyState, Modal, Spinner,
} from '../components/ui';
import {
  formatClockTime,
  formatDate,
  formatTime,
  percentageTone,
  sourceLabel,
} from '../utils';

export default function History({ filters }) {
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [detailId, setDetailId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    api.get('/sessions', { params: { ...filters, status: 'completed', limit: 100 } })
      .then(({ data }) => { if (active) setSessions(data.sessions); })
      .catch((err) => { if (active) setError(getErrorMessage(err, 'Could not load sessions')); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [filters]);

  async function openDetail(sessionId) {
    setDetailId(sessionId);
    setDetail(null);
    setDetailError('');
    setDetailLoading(true);
    try {
      const response = await api.get(`/sessions/${sessionId}`);
      setDetail(response.data);
    } catch (err) {
      setDetailError(getErrorMessage(err, 'Could not load session details'));
    } finally {
      setDetailLoading(false);
    }
  }

  return (
    <div>
      {error && <Alert type="error">{error}</Alert>}
      <Card padded={false}>
        {loading ? (
          <Spinner label="Loading attendance history..." />
        ) : sessions.length === 0 ? (
          <EmptyState icon="history" title="No completed sessions found" message="Try changing the filters, or complete an attendance session first." />
        ) : (
          <div className="table-wrap">
            <table className="responsive-table">
              <thead>
                <tr>
                  <th>Date &amp; time</th>
                  <th>Subject</th>
                  <th>Class</th>
                  <th>Teacher</th>
                  <th>Present</th>
                  <th>Attendance</th>
                  <th className="text-right">Details</th>
                </tr>
              </thead>
              <tbody>
                {sessions.map((session) => (
                  <tr key={session.session_id}>
                    <td data-label="Date &amp; time">
                      <div className="cell-main">{formatDate(session.session_date)}</div>
                      <div className="cell-sub">{session.started_at ? formatTime(session.started_at.slice(11, 19)) : '—'}</div>
                    </td>
                    <td data-label="Subject">
                      <div className="cell-main">{session.subject_name}</div>
                      <div className="cell-sub">{session.subject_code}</div>
                    </td>
                    <td data-label="Class">
                      <div className="cell-main">{session.class_name}</div>
                      <div className="cell-sub">Semester {session.semester} · Section {session.section}</div>
                    </td>
                    <td data-label="Teacher">{session.teacher_name}</td>
                    <td data-label="Present">{session.present_count} / {session.total_students}</td>
                    <td data-label="Attendance"><Badge tone={percentageTone(session.attendance_percentage)}>{session.attendance_percentage}%</Badge></td>
                    <td data-label="Details">
                      <div className="row-actions">
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => openDetail(session.session_id)}>
                          View report
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {detailId && (
        <Modal
          title={detail?.session ? `${detail.session.subject_name} · ${formatDate(detail.session.session_date)}` : 'Session report'}
          subtitle={detail?.session ? `${detail.session.class_name} · ${detail.session.present_count} present, ${detail.session.absent_count} absent · ${detail.session.attendance_percentage}%` : ''}
          size="lg"
          onClose={() => setDetailId(null)}
          footer={<button type="button" className="btn btn-secondary" onClick={() => setDetailId(null)}>Close</button>}
        >
          {detailLoading && <Spinner label="Loading session report..." />}
          {detailError && <Alert type="error">{detailError}</Alert>}
          {detail?.session && (
            <>
              <div className="detail-meta">
                <span><strong>Started:</strong> {detail.session.started_at ? formatTime(detail.session.started_at.slice(11, 19)) : '—'}</span>
                <span><strong>Ended:</strong> {detail.session.end_at ? formatTime(detail.session.end_at.slice(11, 19)) : '—'}</span>
                <span><strong>Teacher:</strong> {detail.session.teacher_name}</span>
                <span><strong>Camera:</strong> {detail.session.camera_index}</span>
              </div>
              <div className="table-wrap">
                <table className="responsive-table">
                  <thead>
                    <tr>
                      <th>Student</th>
                      <th>USN</th>
                      <th>Status</th>
                      <th>Source</th>
                      <th>Marked at</th>
                      <th>Note / correction</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.students.map((student) => (
                      <tr key={student.record_id || student.student_id}>
                        <td data-label="Student" className="cell-main">{student.name}</td>
                        <td data-label="USN">{student.usn}</td>
                        <td data-label="Status"><Badge tone={student.status === 'present' ? 'good' : 'bad'}>{student.status === 'present' ? 'Present' : 'Absent'}</Badge></td>
                        <td data-label="Source">{sourceLabel(student.source)}</td>
                        <td data-label="Marked at">{student.marked_at ? formatClockTime(student.marked_at) : '—'}</td>
                        <td data-label="Note / correction">
                          {student.correction_reason && <div><span className="cell-sub">Correction:</span> {student.correction_reason}</div>}
                          {student.manual_note && <div><span className="cell-sub">Manual entry:</span> {student.manual_note}</div>}
                          {!student.correction_reason && !student.manual_note && '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="inline-note">Use Detailed records for corrections. Each change requires a reason and is logged.</p>
            </>
          )}
        </Modal>
      )}
    </div>
  );
}
