import React, { useCallback, useEffect, useState } from 'react';
import api, { getErrorMessage } from '../api';
import Icon from '../components/Icon';
import {
  Alert, Badge, Card, ConfirmDialog, EmptyState, Field, Modal, PageHeader, Spinner,
} from '../components/ui';

const EMPTY_FORM = { name: '', usn: '', department: 'CSE', semester: 5, section: 'A' };

export default function Students({ registerFace }) {
  const [students, setStudents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [deactivating, setDeactivating] = useState(null);
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    try {
      const params = {};
      if (search.trim()) params.search = search.trim();
      if (statusFilter !== 'all') params.status = statusFilter;
      const response = await api.get('/students', { params });
      setStudents(response.data.students);
      setError('');
    } catch (err) {
      setError(getErrorMessage(err, 'Could not load students'));
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter]);

  useEffect(() => {
    const timer = setTimeout(load, 200);
    return () => clearTimeout(timer);
  }, [load]);

  function openAdd() {
    setEditing(null);
    setForm(EMPTY_FORM);
    setFormError('');
    setModalOpen(true);
  }

  function openEdit(student) {
    setEditing(student);
    setForm({
      name: student.name,
      usn: student.usn,
      department: student.department,
      semester: student.semester,
      section: student.section,
    });
    setFormError('');
    setModalOpen(true);
  }

  async function saveStudent(event) {
    event.preventDefault();
    setFormError('');
    setSaving(true);
    try {
      const payload = { ...form, semester: Number(form.semester) };
      if (editing) {
        await api.patch(`/students/${editing.student_id}`, payload);
        setMessage(`${payload.name} was updated.`);
      } else {
        await api.post('/students', payload);
        setMessage(`${payload.name} was added. You can now register their face.`);
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      setFormError(getErrorMessage(err, 'Could not save student'));
    } finally {
      setSaving(false);
    }
  }

  async function deactivate() {
    if (!deactivating) return;
    setBusyId(deactivating.student_id);
    try {
      await api.delete(`/students/${deactivating.student_id}`);
      setMessage(`${deactivating.name} was deactivated. Face encoding removed; attendance history preserved.`);
      setDeactivating(null);
      await load();
    } catch (err) {
      setError(getErrorMessage(err, 'Could not deactivate student'));
    } finally {
      setBusyId(null);
    }
  }

  async function activate(student) {
    setBusyId(student.student_id);
    try {
      await api.post(`/students/${student.student_id}/activate`);
      setMessage(`${student.name} was reactivated. Re-enroll them in a class and register their face again.`);
      await load();
    } catch (err) {
      setError(getErrorMessage(err, 'Could not reactivate student'));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div>
      <PageHeader
        title="Students"
        actions={(
          <button type="button" className="btn btn-primary" onClick={openAdd}>
            <Icon name="plus" size={17} /> Add student
          </button>
        )}
      />

      {message && <Alert type="success" onClose={() => setMessage('')}>{message}</Alert>}
      {error && <Alert type="error" onClose={() => setError('')}>{error}</Alert>}

      <Card padded={false}>
        <div className="toolbar">
          <div className="search-box">
            <Icon name="search" size={17} />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search by name or USN"
              aria-label="Search students"
            />
          </div>
          <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} aria-label="Filter by status">
            <option value="all">All students</option>
            <option value="active">Active only</option>
            <option value="inactive">Inactive only</option>
          </select>
        </div>

        {loading ? (
          <Spinner label="Loading students..." />
        ) : students.length === 0 ? (
          <EmptyState
            icon="students"
            title="No students found"
            message={search || statusFilter !== 'all' ? 'Try changing the search or filter.' : 'Add your first student to begin.'}
          />
        ) : (
          <div className="table-wrap">
            <table className="responsive-table">
              <thead>
                <tr>
                  <th>Student</th>
                  <th>Department</th>
                  <th>Sem. / section</th>
                  <th>Face registration</th>
                  <th>Status</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {students.map((student) => (
                  <tr key={student.student_id}>
                    <td data-label="Student">
                      <div className="cell-main">{student.name}</div>
                      <div className="cell-sub">{student.usn}</div>
                    </td>
                    <td data-label="Department">{student.department}</td>
                    <td data-label="Sem. / section">{student.semester} · {student.section}</td>
                    <td data-label="Face registration">
                      {student.is_active ? (
                        <button type="button" className="link-button" onClick={() => registerFace(student.student_id)}>
                          {student.face_registered ? (student.consent_given ? 'Registered' : 'Consent pending') : 'Register face'}
                        </button>
                      ) : '—'}
                    </td>
                    <td data-label="Status"><Badge tone={student.is_active ? 'good' : 'neutral'}>{student.is_active ? 'Active' : 'Inactive'}</Badge></td>
                    <td data-label="Actions">
                      <div className="row-actions">
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => openEdit(student)}>
                          <Icon name="edit" size={15} /> Edit
                        </button>
                        {student.is_active ? (
                          <button type="button" className="btn btn-ghost-danger btn-sm" onClick={() => setDeactivating(student)}>
                            Deactivate
                          </button>
                        ) : (
                          <button type="button" className="btn btn-secondary btn-sm" onClick={() => activate(student)} disabled={busyId === student.student_id}>
                            {busyId === student.student_id ? 'Working...' : 'Reactivate'}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {modalOpen && (
        <Modal
          title={editing ? 'Edit student' : 'Add student'}
          onClose={saving ? undefined : () => setModalOpen(false)}
          footer={(
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)} disabled={saving}>Cancel</button>
              <button type="submit" form="student-form" className="btn btn-primary" disabled={saving}>
                {saving ? 'Saving...' : editing ? 'Save changes' : 'Add student'}
              </button>
            </>
          )}
        >
          {formError && <Alert type="error">{formError}</Alert>}
          <form id="student-form" onSubmit={saveStudent} className="form-grid">
            <Field label="Full name" required>
              <input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="e.g. Ananya Sharma" required minLength={2} maxLength={100} />
            </Field>
            <Field label="USN" required hint="Letters, numbers and hyphens only. Stored in uppercase.">
              <input value={form.usn} onChange={(event) => setForm({ ...form, usn: event.target.value.toUpperCase() })} placeholder="e.g. 1RV22CS001" required maxLength={20} />
            </Field>
            <Field label="Department" required>
              <input value={form.department} onChange={(event) => setForm({ ...form, department: event.target.value })} placeholder="e.g. CSE" required maxLength={50} />
            </Field>
            <div className="form-grid two">
              <Field label="Semester" required>
                <select value={form.semester} onChange={(event) => setForm({ ...form, semester: Number(event.target.value) })}>
                  {[1, 2, 3, 4, 5, 6, 7, 8].map((value) => <option key={value} value={value}>Semester {value}</option>)}
                </select>
              </Field>
              <Field label="Section" required>
                <input value={form.section} onChange={(event) => setForm({ ...form, section: event.target.value.toUpperCase() })} placeholder="e.g. A" required maxLength={10} />
              </Field>
            </div>
          </form>
        </Modal>
      )}

      {deactivating && (
        <ConfirmDialog
          title="Deactivate student?"
          message={`${deactivating.name} (${deactivating.usn}) will be removed from class enrollments and their face encoding will be deleted immediately. Attendance history is kept. You can reactivate them later.`}
          confirmLabel="Deactivate student"
          busy={busyId === deactivating.student_id}
          onConfirm={deactivate}
          onCancel={() => setDeactivating(null)}
        />
      )}
    </div>
  );
}
