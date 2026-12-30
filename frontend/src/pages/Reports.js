import React, { useEffect, useMemo, useState } from 'react';
import api, { getErrorMessage } from '../api';
import History from './History';
import Icon from '../components/Icon';
import {
  Alert, Badge, Card, EmptyState, Field, Modal, PageHeader, Spinner,
} from '../components/ui';
import {
  formatClockTime,
  formatDate,
  percentageTone,
  sourceLabel,
} from '../utils';

const EMPTY_FILTERS = {
  date_from: '',
  date_to: '',
  semester: '',
  section: '',
  class_id: '',
  subject_id: '',
  student_id: '',
};

function cleanParams(filters) {
  const params = {};
  Object.entries(filters).forEach(([key, value]) => {
    if (String(value).trim() !== '') params[key] = value;
  });
  return params;
}

export default function Reports({ tab }) {
  const [classes, setClasses] = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [students, setStudents] = useState([]);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [applied, setApplied] = useState({});
  const [recordStatus, setRecordStatus] = useState('');
  const [revision, setRevision] = useState(0);
  const [summary, setSummary] = useState([]);
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [exporting, setExporting] = useState('');

  const [correctionTarget, setCorrectionTarget] = useState(null);
  const [correctionStatus, setCorrectionStatus] = useState('present');
  const [correctionReason, setCorrectionReason] = useState('');
  const [correctionError, setCorrectionError] = useState('');
  const [correctionBusy, setCorrectionBusy] = useState(false);

  useEffect(() => {
    setMessage('');
    setError('');
    setCorrectionTarget(null);
  }, [tab]);

  useEffect(() => {
    if (tab === 'history') return;
    let active = true;
    setLoading(true);
    setError('');
    const params = { ...applied };
    if (tab === 'records') {
      params.limit = 500;
      if (recordStatus) params.status = recordStatus;
    }
    api.get('/reports/' + tab, { params })
      .then(({ data }) => {
        if (!active) return;
        if (tab === 'summary') setSummary(data.summary);
        else setRecords(data.records);
      })
      .catch((err) => { if (active) setError(getErrorMessage(err)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [applied, recordStatus, revision, tab]);

  useEffect(() => {
    Promise.all([api.get('/classes'), api.get('/subjects'), api.get('/students')])
      .then(([classRes, subjectRes, studentRes]) => {
        setClasses(classRes.data.classes);
        setSubjects(subjectRes.data.subjects);
        setStudents(studentRes.data.students);
      })
      .catch((err) => setError(getErrorMessage(err, 'Could not load filter options')));
  }, []);

  const sections = useMemo(() => {
    const source = filters.semester
      ? classes.filter((cls) => String(cls.semester) === String(filters.semester))
      : classes;
    return [...new Set(source.map((cls) => cls.section))].sort();
  }, [classes, filters.semester]);

  const filteredSubjects = useMemo(
    () => (filters.class_id ? subjects.filter((subject) => String(subject.class_id) === String(filters.class_id)) : subjects),
    [subjects, filters.class_id]
  );

  function updateFilter(key, value) {
    setFilters((current) => ({
      ...current,
      [key]: value,
      ...(key === 'semester' ? { section: '' } : {}),
      ...(['semester', 'section'].includes(key) ? { class_id: '' } : {}),
      ...(['semester', 'section', 'class_id'].includes(key) ? { subject_id: '' } : {}),
    }));
  }

  function apply(event) {
    event.preventDefault();
    setApplied(cleanParams(filters));
  }

  function reset() {
    setFilters(EMPTY_FILTERS);
    setApplied({});
    setRecordStatus('');
  }

  async function exportCsv(type) {
    setExporting(type);
    setError('');
    try {
      const params = {
        ...cleanParams(applied),
        type,
        ...(type === 'records' && recordStatus ? { status: recordStatus } : {}),
      };
      const response = await api.get('/reports/export.csv', { params, responseType: 'blob', timeout: 30000 });
      const url = URL.createObjectURL(new Blob([response.data], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = type === 'summary' ? 'attendance_summary.csv' : 'attendance_records.csv';
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setMessage(`${type === 'summary' ? 'Summary' : 'Records'} CSV downloaded.`);
    } catch (err) {
      setError(getErrorMessage(err, 'Could not export CSV'));
    } finally {
      setExporting('');
    }
  }

  function openCorrection(record) {
    setCorrectionTarget(record);
    setCorrectionStatus(record.status === 'present' ? 'absent' : 'present');
    setCorrectionReason('');
    setCorrectionError('');
  }

  async function submitCorrection(event) {
    event.preventDefault();
    if (!correctionTarget) return;
    if (correctionReason.trim().length < 3) {
      setCorrectionError('Enter a short reason (at least 3 characters).');
      return;
    }
    setCorrectionBusy(true);
    setCorrectionError('');
    try {
      await api.post(`/attendance/records/${correctionTarget.record_id}/correct`, {
        status: correctionStatus,
        reason: correctionReason.trim(),
      });
      setMessage(`${correctionTarget.name}'s attendance was corrected to ${correctionStatus}. The reason was recorded.`);
      setCorrectionTarget(null);
      setRevision((value) => value + 1);
    } catch (err) {
      setCorrectionError(getErrorMessage(err, 'Could not correct attendance'));
    } finally {
      setCorrectionBusy(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="History &amp; reports"
        actions={tab !== 'history' && (
          <button type="button" className="btn btn-secondary" onClick={() => exportCsv(tab)} disabled={Boolean(exporting)}>
            <Icon name="download" size={16} /> {exporting ? 'Exporting...' : 'Export CSV'}
          </button>
        )}
      />
      <nav className="tabs" aria-label="Report views">
        <a href="#/history" aria-current={tab === 'history' ? 'page' : undefined}>Session history</a>
        <a href="#/reports" aria-current={tab === 'summary' ? 'page' : undefined}>Student summaries</a>
        <a href="#/records" aria-current={tab === 'records' ? 'page' : undefined}>Detailed records</a>
      </nav>

      {message && <Alert type="success" onClose={() => setMessage('')}>{message}</Alert>}
      {error && <Alert type="error" onClose={() => setError('')}>{error}</Alert>}

      <Card className="filters">
        <form onSubmit={apply} className="filter-grid">
          <Field label="From date">
            <input type="date" value={filters.date_from} onChange={(event) => updateFilter('date_from', event.target.value)} />
          </Field>
          <Field label="To date">
            <input type="date" value={filters.date_to} onChange={(event) => updateFilter('date_to', event.target.value)} />
          </Field>
          <Field label="Semester">
            <select value={filters.semester} onChange={(event) => updateFilter('semester', event.target.value)}>
              <option value="">All semesters</option>
              {[1, 2, 3, 4, 5, 6, 7, 8].map((value) => <option key={value} value={value}>Semester {value}</option>)}
            </select>
          </Field>
          <Field label="Section">
            <select value={filters.section} onChange={(event) => updateFilter('section', event.target.value)}>
              <option value="">All sections</option>
              {sections.map((value) => <option key={value} value={value}>Section {value}</option>)}
            </select>
          </Field>
          <Field label="Class">
            <select value={filters.class_id} onChange={(event) => updateFilter('class_id', event.target.value)}>
              <option value="">All classes</option>
              {classes
                .filter((cls) => (!filters.semester || String(cls.semester) === String(filters.semester)) && (!filters.section || cls.section === filters.section))
                .map((cls) => <option key={cls.class_id} value={cls.class_id}>{cls.name}</option>)}
            </select>
          </Field>
          <Field label="Subject">
            <select value={filters.subject_id} onChange={(event) => updateFilter('subject_id', event.target.value)}>
              <option value="">All subjects</option>
              {filteredSubjects.map((subject) => <option key={subject.subject_id} value={subject.subject_id}>{subject.subject_code} · {subject.subject_name}</option>)}
            </select>
          </Field>
          <Field label="Student">
            <select value={filters.student_id} onChange={(event) => updateFilter('student_id', event.target.value)}>
              <option value="">All students</option>
              {students.map((student) => <option key={student.student_id} value={student.student_id}>{student.name} · {student.usn}</option>)}
            </select>
          </Field>
          <div className="filter-actions">
            <button type="submit" className="btn btn-primary"><Icon name="search" size={16} /> Apply filters</button>
            <button type="button" className="btn btn-secondary" onClick={reset}>Reset</button>
          </div>
        </form>
      </Card>

      {tab === 'history' ? (
        <History filters={applied} />
      ) : tab === 'summary' ? (
        <Card padded={false}>
          {loading ? (
            <Spinner label="Loading summary..." />
          ) : summary.length === 0 ? (
            <EmptyState icon="reports" title="No attendance data" message="Complete an attendance session, or change the filters." />
          ) : (
            <div className="table-wrap">
              <table className="responsive-table">
                <thead>
                  <tr>
                    <th>Student</th>
                    <th>USN</th>
                    <th>Department</th>
                    <th>Semester / Section</th>
                    <th>Total classes</th>
                    <th>Attended</th>
                    <th>Missed</th>
                    <th>Attendance</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.map((row) => (
                    <tr key={row.student_id}>
                      <td data-label="Student" className="cell-main">{row.name}</td>
                      <td data-label="USN">{row.usn}</td>
                      <td data-label="Department">{row.department}</td>
                      <td data-label="Semester / Section">{row.semester} · {row.section}</td>
                      <td data-label="Total classes">{row.total_classes}</td>
                      <td data-label="Attended">{row.attended_classes}</td>
                      <td data-label="Missed">{row.missed_classes}</td>
                      <td data-label="Attendance">
                        <div className="percentage-cell">
                          <Badge tone={percentageTone(row.percentage)}>{row.percentage}%</Badge>
                          <div className="progress-track small">
                            <div className={`progress-fill tone-${percentageTone(row.percentage)}`} style={{ width: `${Math.min(100, Number(row.percentage) || 0)}%` }} />
                          </div>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      ) : (
        <Card
          padded={false}
          title="Up to 500 matching records"
          actions={(
            <select value={recordStatus} onChange={(event) => setRecordStatus(event.target.value)} aria-label="Filter records by status">
              <option value="">All statuses</option>
              <option value="present">Present only</option>
              <option value="absent">Absent only</option>
            </select>
          )}
        >
          {loading ? (
            <Spinner label="Loading records..." />
          ) : records.length === 0 ? (
            <EmptyState icon="reports" title="No attendance records" message="Complete an attendance session, or change the filters." />
          ) : (
            <div className="table-wrap">
              <table className="responsive-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Student</th>
                    <th>Class &amp; subject</th>
                    <th>Status</th>
                    <th>Source</th>
                    <th>Marked at</th>
                    <th>Correction reason</th>
                    <th className="text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {records.map((record) => (
                    <tr key={record.record_id}>
                      <td data-label="Date">{formatDate(record.session_date)}</td>
                      <td data-label="Student">
                        <div className="cell-main">{record.name}</div>
                        <div className="cell-sub">{record.usn}</div>
                      </td>
                      <td data-label="Class &amp; subject">
                        <div className="cell-main">{record.subject_name}</div>
                        <div className="cell-sub">{record.class_name} · Sem {record.semester} {record.section}</div>
                      </td>
                      <td data-label="Status"><Badge tone={record.status === 'present' ? 'good' : 'bad'}>{record.status === 'present' ? 'Present' : 'Absent'}</Badge></td>
                      <td data-label="Source">
                        {sourceLabel(record.source)}
                        {record.is_corrected && <div className="cell-sub">Corrected</div>}
                      </td>
                      <td data-label="Marked at">{record.marked_at ? formatClockTime(record.marked_at) : '—'}</td>
                      <td data-label="Correction reason">
                        {record.correction_reason || record.manual_note || '—'}
                      </td>
                      <td data-label="Action">
                        <div className="row-actions">
                          <button type="button" className="btn btn-secondary btn-sm" onClick={() => openCorrection(record)}>
                            <Icon name="edit" size={14} /> Correct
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
      )}

      {correctionTarget && (
        <Modal
          title="Correct attendance"
          subtitle={`${correctionTarget.name} · ${correctionTarget.subject_name} · ${formatDate(correctionTarget.session_date)}`}
          size="sm"
          onClose={correctionBusy ? undefined : () => setCorrectionTarget(null)}
          footer={(
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setCorrectionTarget(null)} disabled={correctionBusy}>Cancel</button>
              <button type="submit" form="correction-form" className="btn btn-primary" disabled={correctionBusy}>
                {correctionBusy ? 'Saving...' : 'Save correction'}
              </button>
            </>
          )}
        >
          {correctionError && <Alert type="error">{correctionError}</Alert>}
          <form id="correction-form" onSubmit={submitCorrection} className="form-stack">
            <p className="confirm-message">
              Current status: <strong>{correctionTarget.status === 'present' ? 'Present' : 'Absent'}</strong>. Manual correction is an exception for cases where face recognition failed; the reason is stored in the audit trail.
            </p>
            <Field label="New status" required>
              <select value={correctionStatus} onChange={(event) => setCorrectionStatus(event.target.value)}>
                <option value="present">Present</option>
                <option value="absent">Absent</option>
              </select>
            </Field>
            <Field label="Reason for correction" required hint="Required. Visible in reports and stored with the correction.">
              <textarea
                rows={3}
                value={correctionReason}
                onChange={(event) => setCorrectionReason(event.target.value)}
                placeholder="e.g. Student was present but face was occluded"
                maxLength={255}
                required
                autoFocus
              />
            </Field>
          </form>
        </Modal>
      )}
    </div>
  );
}
