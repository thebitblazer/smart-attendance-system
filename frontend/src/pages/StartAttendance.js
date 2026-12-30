import React, { useEffect, useMemo, useState } from 'react';
import api, { getErrorMessage } from '../api';
import Icon from '../components/Icon';
import {
  Alert, Badge, Card, EmptyState, Field, PageHeader, Spinner,
} from '../components/ui';

export default function StartAttendance({ navigate, openLive }) {
  const [classes, setClasses] = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [cameras, setCameras] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);

  const [semester, setSemester] = useState('');
  const [section, setSection] = useState('');
  const [classId, setClassId] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [cameraIndex, setCameraIndex] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [classRes, subjectRes, cameraRes, currentRes] = await Promise.all([
          api.get('/classes'),
          api.get('/subjects'),
          api.get('/system/cameras'),
          api.get('/sessions/current'),
        ]);
        if (cancelled) return;
        if (currentRes.data.session) {
          openLive(currentRes.data.session.session_id);
          return;
        }
        const classList = classRes.data.classes;
        const subjectList = subjectRes.data.subjects;
        setClasses(classList);
        setSubjects(subjectList);
        setCameras(cameraRes.data.cameras);

        if (classList.length > 0) {
          const firstClass = classList[0];
          setSemester(String(firstClass.semester));
          setSection(firstClass.section);
          setClassId(String(firstClass.class_id));
          const firstSubject = subjectList.find((subject) => subject.class_id === firstClass.class_id);
          setSubjectId(firstSubject ? String(firstSubject.subject_id) : '');
        }
      } catch (err) {
        setError(getErrorMessage(err, 'Could not load attendance options'));
      } finally {
        setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [openLive]);

  const semesters = useMemo(
    () => [...new Set(classes.map((cls) => cls.semester))].sort((a, b) => a - b),
    [classes]
  );
  const sections = useMemo(
    () => [...new Set(classes.filter((cls) => String(cls.semester) === String(semester)).map((cls) => cls.section))].sort(),
    [classes, semester]
  );
  const filteredClasses = useMemo(
    () => classes.filter((cls) => String(cls.semester) === String(semester) && cls.section === section),
    [classes, semester, section]
  );
  const filteredSubjects = useMemo(
    () => subjects.filter((subject) => String(subject.class_id) === String(classId)),
    [subjects, classId]
  );

  useEffect(() => {
    if (sections.length > 0 && !sections.includes(section)) setSection(sections[0]);
  }, [sections, section]);

  useEffect(() => {
    if (filteredClasses.length > 0 && !filteredClasses.some((cls) => String(cls.class_id) === String(classId))) {
      setClassId(String(filteredClasses[0].class_id));
    }
  }, [filteredClasses, classId]);

  useEffect(() => {
    if (filteredSubjects.length > 0 && !filteredSubjects.some((subject) => String(subject.subject_id) === String(subjectId))) {
      setSubjectId(String(filteredSubjects[0].subject_id));
    }
    if (filteredSubjects.length === 0) setSubjectId('');
  }, [filteredSubjects, subjectId]);

  const selectedClass = classes.find((cls) => String(cls.class_id) === String(classId));
  const selectedSubject = subjects.find((subject) => String(subject.subject_id) === String(subjectId));
  const selectedCamera = cameras.find((camera) => camera.index === Number(cameraIndex));

  const canStart = Boolean(
    selectedSubject
    && !starting
    && selectedSubject.enrolled_count > 0
    && selectedSubject.registered_count > 0
    && selectedCamera
    && !selectedCamera.in_use
  );

  async function startAttendance() {
    if (!selectedSubject) return;
    setError('');
    setStarting(true);
    try {
      const response = await api.post('/sessions', {
        subject_id: selectedSubject.subject_id,
        camera_index: Number(cameraIndex),
      }, { timeout: 35000 });
      openLive(response.data.session.session_id);
    } catch (err) {
      setError(getErrorMessage(err, 'Could not start attendance'));
      if (err?.response?.data?.code === 'SESSION_ALREADY_OPEN') {
        api.get('/sessions/current').then((res) => res.data.session && openLive(res.data.session.session_id)).catch(() => {});
      }
      setStarting(false);
    }
  }

  if (loading) return <Spinner label="Loading attendance setup..." />;

  return (
    <div>
      <PageHeader title="Attendance" />

      {error && <Alert type="error" onClose={() => setError('')}>{error}</Alert>}

      {classes.length === 0 ? (
        <Card>
          <EmptyState
            icon="classes"
            title="Create a class first"
            message="Attendance needs a class with enrolled students and a subject assigned to you."
            action={<button type="button" className="btn btn-primary" onClick={() => navigate('classes')}>Go to Classes &amp; Subjects</button>}
          />
        </Card>
      ) : (
        <div className="start-layout">
          <Card title="Session details">
            <div className="form-grid">
              <div className="form-grid two">
                <Field label="Semester" required>
                  <select value={semester} onChange={(event) => { setSemester(event.target.value); setError(''); }}>
                    {semesters.map((value) => <option key={value} value={value}>Semester {value}</option>)}
                  </select>
                </Field>
                <Field label="Section" required>
                  <select value={section} onChange={(event) => { setSection(event.target.value); setError(''); }}>
                    {sections.map((value) => <option key={value} value={value}>Section {value}</option>)}
                  </select>
                </Field>
              </div>

              <Field label="Class" required>
                <select value={classId} onChange={(event) => { setClassId(event.target.value); setError(''); }}>
                  {filteredClasses.map((cls) => (
                    <option key={cls.class_id} value={cls.class_id}>
                      {cls.name} · {cls.enrolled_count} enrolled
                    </option>
                  ))}
                </select>
              </Field>

              <Field label="Subject" required>
                {filteredSubjects.length === 0 ? (
                  <div className="inline-empty">
                    No subjects are assigned to you for this class.
                    <button type="button" className="link-button" onClick={() => navigate('classes')}>Add a subject</button>
                  </div>
                ) : (
                  <select value={subjectId} onChange={(event) => { setSubjectId(event.target.value); setError(''); }}>
                    {filteredSubjects.map((subject) => (
                      <option key={subject.subject_id} value={subject.subject_id}>
                        {subject.subject_code} · {subject.subject_name}
                      </option>
                    ))}
                  </select>
                )}
              </Field>

              <Field label="Camera" required>
                <select value={cameraIndex} onChange={(event) => setCameraIndex(Number(event.target.value))}>
                  {cameras.map((camera) => (
                    <option key={camera.index} value={camera.index} disabled={camera.in_use && camera.index !== cameraIndex}>
                      {camera.label}{camera.in_use ? ' — in use' : ''}
                    </option>
                  ))}
                </select>
              </Field>
            </div>

            <div className="form-actions start-actions">
              <button type="button" className="btn btn-primary btn-lg" onClick={startAttendance} disabled={!canStart}>
                <Icon name="play" size={19} />
                {starting ? 'Opening camera...' : 'Start attendance'}
              </button>
              {selectedCamera?.in_use && <span className="inline-note">Choose an available camera.</span>}
            </div>
          </Card>

          <div className="start-side">
            <Card title="Class overview">
              {selectedSubject ? (
                <>
                  <div className="subject-summary">
                    <div className="subject-summary-head">
                      <div>
                        <div className="eyebrow">{selectedSubject.subject_code}</div>
                        <h3>{selectedSubject.subject_name}</h3>
                        <p>{selectedClass?.name} · {selectedClass?.department}</p>
                      </div>
                      <Badge tone="info">Camera {cameraIndex}</Badge>
                    </div>
                    <div className="summary-grid">
                      <div>
                        <span>Enrolled students</span>
                        <strong>{selectedSubject.enrolled_count}</strong>
                      </div>
                      <div>
                        <span>Faces ready</span>
                        <strong>{selectedSubject.registered_count}</strong>
                      </div>
                    </div>
                  </div>

                  {selectedSubject.enrolled_count === 0 && (
                    <Alert type="warning">This class has no active enrolled students. Enroll students first.</Alert>
                  )}
                  {selectedSubject.enrolled_count > 0 && selectedSubject.registered_count === 0 && (
                    <Alert type="warning">
                      No enrolled students have an active face registration. Register faces before starting attendance.
                      {' '}
                      <button type="button" className="link-button" onClick={() => navigate('faces')}>Register faces</button>
                    </Alert>
                  )}
                  {selectedSubject.enrolled_count > selectedSubject.registered_count && selectedSubject.registered_count > 0 && (
                    <Alert type="info">
                      {selectedSubject.enrolled_count - selectedSubject.registered_count} student(s) have no active face registration.
                      They will stay pending and can be marked present manually during the session.
                    </Alert>
                  )}
                </>
              ) : (
                <p className="inline-note">Select a subject to see its readiness summary.</p>
              )}
            </Card>

            <p className="inline-note">Only enrolled students are matched. If the camera disconnects, resume or finalize the interrupted session.</p>
          </div>
        </div>
      )}
    </div>
  );
}
