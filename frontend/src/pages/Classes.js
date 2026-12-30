import React, { useCallback, useEffect, useState } from 'react';
import api, { getErrorMessage } from '../api';
import Icon from '../components/Icon';
import {
  Alert, Badge, Card, ConfirmDialog, EmptyState, Field, Modal, PageHeader, Spinner,
} from '../components/ui';

const EMPTY_CLASS = { name: '', department: 'CSE', semester: 5, section: 'A' };
const EMPTY_SUBJECT = { subject_code: '', subject_name: '', teacher_id: '' };

function faceStatus(student) {
  if (student.face_registered && student.consent_given) return <Badge tone="good">Registered</Badge>;
  if (student.face_registered) return <Badge tone="warn">Consent pending</Badge>;
  return <Badge tone="neutral">Not registered</Badge>;
}

export default function Classes({ teacher }) {
  const isAdmin = teacher.role === 'admin';
  const [classes, setClasses] = useState([]);
  const [allStudents, setAllStudents] = useState([]);
  const [teachers, setTeachers] = useState([]);
  const [selectedClassId, setSelectedClassId] = useState(null);
  const [classStudents, setClassStudents] = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const [classModal, setClassModal] = useState(null); // { editing }
  const [classForm, setClassForm] = useState(EMPTY_CLASS);
  const [classFormError, setClassFormError] = useState('');
  const [classSaving, setClassSaving] = useState(false);

  const [subjectModal, setSubjectModal] = useState(null); // { editing }
  const [subjectForm, setSubjectForm] = useState(EMPTY_SUBJECT);
  const [subjectFormError, setSubjectFormError] = useState('');
  const [subjectSaving, setSubjectSaving] = useState(false);

  const [enrollStudentId, setEnrollStudentId] = useState('');
  const [enrollBusy, setEnrollBusy] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const selectedClass = classes.find((cls) => cls.class_id === selectedClassId) || null;
  const canManageClass = selectedClass && (isAdmin || selectedClass.created_by === teacher.teacher_id);

  const loadClasses = useCallback(async (preferredId) => {
    try {
      const response = await api.get('/classes');
      const list = response.data.classes;
      setClasses(list);
      setError('');
      setSelectedClassId((current) => {
        if (preferredId && list.some((cls) => cls.class_id === preferredId)) return preferredId;
        if (current && list.some((cls) => cls.class_id === current)) return current;
        return list.length > 0 ? list[0].class_id : null;
      });
    } catch (err) {
      setError(getErrorMessage(err, 'Could not load classes'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadClasses();
    api.get('/students').then((response) => setAllStudents(response.data.students)).catch(() => {});
    if (isAdmin) {
      api.get('/system/teachers').then((response) => setTeachers(response.data.teachers)).catch(() => {});
    }
  }, [loadClasses, isAdmin]);

  const loadDetails = useCallback(async () => {
    if (!selectedClassId) {
      setClassStudents([]);
      setSubjects([]);
      return;
    }
    setDetailLoading(true);
    try {
      const [studentsRes, subjectsRes] = await Promise.all([
        api.get(`/classes/${selectedClassId}/students`),
        api.get('/subjects', { params: { class_id: selectedClassId } }),
      ]);
      setClassStudents(studentsRes.data.students);
      setSubjects(subjectsRes.data.subjects);
      setError('');
    } catch (err) {
      setError(getErrorMessage(err, 'Could not load class details'));
    } finally {
      setDetailLoading(false);
    }
  }, [selectedClassId]);

  useEffect(() => { loadDetails(); }, [loadDetails]);

  const enrolledIds = new Set(classStudents.map((student) => student.student_id));
  const availableStudents = allStudents.filter((student) => student.is_active && !enrolledIds.has(student.student_id));

  function openAddClass() {
    setClassForm(EMPTY_CLASS);
    setClassFormError('');
    setClassModal({ editing: null });
  }

  function openEditClass() {
    if (!selectedClass) return;
    setClassForm({
      name: selectedClass.name,
      department: selectedClass.department,
      semester: selectedClass.semester,
      section: selectedClass.section,
    });
    setClassFormError('');
    setClassModal({ editing: selectedClass });
  }

  async function saveClass(event) {
    event.preventDefault();
    setClassSaving(true);
    setClassFormError('');
    try {
      const payload = { ...classForm, semester: Number(classForm.semester) };
      let response;
      if (classModal.editing) {
        response = await api.patch(`/classes/${classModal.editing.class_id}`, payload);
        setMessage('Class updated.');
      } else {
        response = await api.post('/classes', payload);
        setMessage('Class created. Add subjects and enroll students below.');
      }
      setClassModal(null);
      await loadClasses(response.data.class.class_id);
    } catch (err) {
      setClassFormError(getErrorMessage(err, 'Could not save class'));
    } finally {
      setClassSaving(false);
    }
  }

  function openAddSubject() {
    setSubjectForm({ ...EMPTY_SUBJECT, teacher_id: String(teacher.teacher_id) });
    setSubjectFormError('');
    setSubjectModal({ editing: null });
  }

  function openEditSubject(subject) {
    setSubjectForm({
      subject_code: subject.subject_code,
      subject_name: subject.subject_name,
      teacher_id: String(subject.teacher_id),
    });
    setSubjectFormError('');
    setSubjectModal({ editing: subject });
  }

  async function saveSubject(event) {
    event.preventDefault();
    setSubjectSaving(true);
    setSubjectFormError('');
    try {
      const payload = {
        subject_code: subjectForm.subject_code,
        subject_name: subjectForm.subject_name,
      };
      if (isAdmin && subjectForm.teacher_id) payload.teacher_id = Number(subjectForm.teacher_id);
      if (subjectModal.editing) {
        await api.patch(`/subjects/${subjectModal.editing.subject_id}`, payload);
        setMessage('Subject updated.');
      } else {
        await api.post('/subjects', { ...payload, class_id: selectedClassId });
        setMessage('Subject created. It is now available on the Start Attendance page.');
      }
      setSubjectModal(null);
      await loadDetails();
      await loadClasses(selectedClassId);
    } catch (err) {
      setSubjectFormError(getErrorMessage(err, 'Could not save subject'));
    } finally {
      setSubjectSaving(false);
    }
  }

  async function addStudentToClass(event) {
    event.preventDefault();
    if (!enrollStudentId) return;
    setEnrollBusy(true);
    try {
      await api.post(`/classes/${selectedClassId}/students`, { student_ids: [Number(enrollStudentId)] });
      setEnrollStudentId('');
      setMessage('Student enrolled.');
      await loadDetails();
      await loadClasses(selectedClassId);
    } catch (err) {
      setError(getErrorMessage(err, 'Could not enroll student'));
    } finally {
      setEnrollBusy(false);
    }
  }

  function askConfirm(title, messageText, confirmLabel, action, tone = 'danger') {
    setConfirm({ title, message: messageText, confirmLabel, action, tone });
  }

  async function runConfirm() {
    if (!confirm) return;
    setConfirmBusy(true);
    try {
      await confirm.action();
      setConfirm(null);
    } catch (err) {
      setError(getErrorMessage(err, 'Action failed'));
      setConfirm(null);
    } finally {
      setConfirmBusy(false);
    }
  }

  if (loading) return <Spinner label="Loading classes..." />;

  return (
    <div>
      <PageHeader
        title="Classes &amp; subjects"
        actions={(
          <button type="button" className="btn btn-primary" onClick={openAddClass}>
            <Icon name="plus" size={17} /> Add class
          </button>
        )}
      />

      {message && <Alert type="success" onClose={() => setMessage('')}>{message}</Alert>}
      {error && <Alert type="error" onClose={() => setError('')}>{error}</Alert>}

      {classes.length === 0 ? (
        <Card>
          <EmptyState
            icon="classes"
            title="No classes yet"
            message="Create a class for a semester and section, then add subjects and enroll students."
          />
        </Card>
      ) : (
        <div className="classes-layout">
          <div className="class-detail">
            {selectedClass && (
              <>
                <Card
                  className="class-selector"
                  title={(
                    <label>Class
                      <select value={selectedClassId} onChange={(e) => {
                        setSelectedClassId(Number(e.target.value));
                        setEnrollStudentId('');
                        setError('');
                      }}>
                        {classes.map((cls) => <option key={cls.class_id} value={cls.class_id}>{cls.name} · {cls.department} · Sem {cls.semester} / {cls.section}</option>)}
                      </select>
                    </label>
                  )}
                  actions={canManageClass && (
                    <>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={openEditClass}>
                        <Icon name="edit" size={15} /> Edit
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost-danger btn-sm"
                        onClick={() => askConfirm(
                          'Delete class?',
                          'A class can only be deleted when it has no subjects, enrolled students or attendance history.',
                          'Delete class',
                          async () => {
                            await api.delete(`/classes/${selectedClass.class_id}`);
                            setMessage('Class deleted.');
                            setSelectedClassId(null);
                            await loadClasses();
                          }
                        )}
                      >
                        <Icon name="trash" size={15} /> Delete
                      </button>
                    </>
                  )}
                />

                <Card
                  title={`Subjects (${selectedClass.subject_count})`}
                  actions={<button type="button" className="btn btn-primary btn-sm" onClick={openAddSubject}><Icon name="plus" size={15} /> Add subject</button>}
                  padded={false}
                >
                  {subjects.length === 0 ? (
                    <EmptyState icon="classes" title="No subjects in this class" message="Add a subject so attendance can be started for it." />
                  ) : (
                    <div className="table-wrap">
                      <table className="responsive-table">
                        <thead>
                          <tr>
                            <th>Code</th>
                            <th>Subject</th>
                            <th>Teacher</th>
                            <th className="text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {subjects.map((subject) => (
                            <tr key={subject.subject_id}>
                              <td data-label="Code"><Badge tone="neutral">{subject.subject_code}</Badge></td>
                              <td data-label="Subject" className="cell-main">{subject.subject_name}</td>
                              <td data-label="Teacher">{subject.teacher_name}</td>
                              <td data-label="Actions">
                                <div className="row-actions">
                                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => openEditSubject(subject)}>
                                    <Icon name="edit" size={15} /> Edit
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-ghost-danger btn-sm"
                                    onClick={() => askConfirm(
                                      'Delete subject?',
                                      `Delete "${subject.subject_name}"? Subjects with attendance history cannot be deleted.`,
                                      'Delete subject',
                                      async () => {
                                        await api.delete(`/subjects/${subject.subject_id}`);
                                        setMessage('Subject deleted.');
                                        await loadDetails();
                                        await loadClasses(selectedClassId);
                                      }
                                    )}
                                  >
                                    <Icon name="trash" size={15} /> Delete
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

                <Card
                  title={`Enrolled students (${selectedClass.enrolled_count})`}
                  padded={false}
                >
                  {availableStudents.length > 0 && (
                    <form className="enroll-form" onSubmit={addStudentToClass}>
                      <select value={enrollStudentId} onChange={(event) => setEnrollStudentId(event.target.value)} disabled={enrollBusy}>
                        <option value="">Select an active student to enroll</option>
                        {availableStudents.map((student) => (
                          <option key={student.student_id} value={student.student_id}>
                            {student.name} · {student.usn} · Sem {student.semester} {student.section}
                          </option>
                        ))}
                      </select>
                      <button type="submit" className="btn btn-primary" disabled={!enrollStudentId || enrollBusy}>
                        {enrollBusy ? 'Adding...' : 'Enroll student'}
                      </button>
                    </form>
                  )}
                  {availableStudents.length === 0 && classStudents.length > 0 && (
                    <p className="inline-note">No other active students available.</p>
                  )}

                  {detailLoading ? (
                    <Spinner label="Loading class details..." />
                  ) : classStudents.length === 0 ? (
                    <EmptyState icon="students" title="No students enrolled" message="Enroll students so they can be recognized during attendance." />
                  ) : (
                    <div className="table-wrap">
                      <table className="responsive-table">
                        <thead>
                          <tr>
                            <th>Student</th>
                            <th>USN</th>
                            <th>Semester / Section</th>
                            <th>Face</th>
                            <th>Status</th>
                            <th className="text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {classStudents.map((student) => (
                            <tr key={student.student_id}>
                              <td data-label="Student" className="cell-main">{student.name}</td>
                              <td data-label="USN">{student.usn}</td>
                              <td data-label="Semester / Section">{student.semester} · {student.section}</td>
                              <td data-label="Face">{faceStatus(student)}</td>
                              <td data-label="Status"><Badge tone={student.is_active ? 'good' : 'neutral'}>{student.is_active ? 'Active' : 'Inactive'}</Badge></td>
                              <td data-label="Actions">
                                <div className="row-actions">
                                  <button
                                    type="button"
                                    className="btn btn-ghost-danger btn-sm"
                                    onClick={() => askConfirm(
                                      'Remove from class?',
                                      `Remove ${student.name} from ${selectedClass.name}? Attendance history is preserved. Future sessions will not include them.`,
                                      'Remove student',
                                      async () => {
                                        await api.delete(`/classes/${selectedClass.class_id}/students/${student.student_id}`);
                                        setMessage('Student removed from class.');
                                        await loadDetails();
                                        await loadClasses(selectedClassId);
                                      }
                                    )}
                                  >
                                    Remove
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
              </>
            )}
          </div>
        </div>
      )}

      {classModal && (
        <Modal
          title={classModal.editing ? 'Edit class' : 'Add class'}
          subtitle="Classes are unique by department, semester and section."
          onClose={classSaving ? undefined : () => setClassModal(null)}
          footer={(
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setClassModal(null)} disabled={classSaving}>Cancel</button>
              <button type="submit" form="class-form" className="btn btn-primary" disabled={classSaving}>
                {classSaving ? 'Saving...' : classModal.editing ? 'Save changes' : 'Create class'}
              </button>
            </>
          )}
        >
          {classFormError && <Alert type="error">{classFormError}</Alert>}
          <form id="class-form" onSubmit={saveClass} className="form-grid">
            <Field label="Class name" hint="Leave blank to generate a name from department, semester and section.">
              <input value={classForm.name} onChange={(event) => setClassForm({ ...classForm, name: event.target.value })} placeholder="e.g. CSE Semester 5 - A" maxLength={80} />
            </Field>
            <div className="form-grid two">
              <Field label="Department" required>
                <input value={classForm.department} onChange={(event) => setClassForm({ ...classForm, department: event.target.value })} required maxLength={50} />
              </Field>
              <Field label="Section" required>
                <input value={classForm.section} onChange={(event) => setClassForm({ ...classForm, section: event.target.value.toUpperCase() })} required maxLength={10} />
              </Field>
            </div>
            <Field label="Semester" required>
              <select value={classForm.semester} onChange={(event) => setClassForm({ ...classForm, semester: Number(event.target.value) })}>
                {[1, 2, 3, 4, 5, 6, 7, 8].map((value) => <option key={value} value={value}>Semester {value}</option>)}
              </select>
            </Field>
          </form>
        </Modal>
      )}

      {subjectModal && (
        <Modal
          title={subjectModal.editing ? 'Edit subject' : 'Add subject'}
          subtitle={`Class: ${selectedClass?.name || ''}`}
          onClose={subjectSaving ? undefined : () => setSubjectModal(null)}
          footer={(
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setSubjectModal(null)} disabled={subjectSaving}>Cancel</button>
              <button type="submit" form="subject-form" className="btn btn-primary" disabled={subjectSaving}>
                {subjectSaving ? 'Saving...' : subjectModal.editing ? 'Save changes' : 'Create subject'}
              </button>
            </>
          )}
        >
          {subjectFormError && <Alert type="error">{subjectFormError}</Alert>}
          <form id="subject-form" onSubmit={saveSubject} className="form-grid">
            <div className="form-grid two">
              <Field label="Subject code" required hint="e.g. CS501">
                <input value={subjectForm.subject_code} onChange={(event) => setSubjectForm({ ...subjectForm, subject_code: event.target.value.toUpperCase() })} required maxLength={20} />
              </Field>
              <Field label="Subject name" required>
                <input value={subjectForm.subject_name} onChange={(event) => setSubjectForm({ ...subjectForm, subject_name: event.target.value })} placeholder="e.g. Database Management" required maxLength={100} />
              </Field>
            </div>
            {isAdmin && (
              <Field label="Assigned teacher" required>
                <select value={subjectForm.teacher_id} onChange={(event) => setSubjectForm({ ...subjectForm, teacher_id: event.target.value })} required>
                  <option value="">Select a teacher</option>
                  {teachers.map((item) => (
                    <option key={item.teacher_id} value={item.teacher_id}>{item.full_name} ({item.email})</option>
                  ))}
                </select>
              </Field>
            )}
          </form>
        </Modal>
      )}

      {confirm && (
        <ConfirmDialog
          title={confirm.title}
          message={confirm.message}
          confirmLabel={confirm.confirmLabel}
          tone={confirm.tone}
          busy={confirmBusy}
          onConfirm={runConfirm}
          onCancel={() => setConfirm(null)}
        />
      )}
    </div>
  );
}
