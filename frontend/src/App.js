import React, { useCallback, useEffect, useState } from 'react';
import api, { getErrorMessage } from './api';
import Icon from './components/Icon';
import { Spinner } from './components/ui';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Students from './pages/Students';
import FaceRegistration from './pages/FaceRegistration';
import Classes from './pages/Classes';
import StartAttendance from './pages/StartAttendance';
import LiveAttendance from './pages/LiveAttendance';
import Reports from './pages/Reports';
import Settings from './pages/Settings';
import './App.css';

const navigation = {
  dashboard: 'Dashboard',
  attendance: 'Attendance',
  students: 'Students',
  faces: 'Face registration',
  classes: 'Classes & subjects',
  history: 'History & reports',
  settings: 'Settings',
};

const VALID_PAGES = new Set([...Object.keys(navigation), 'live', 'reports', 'records']);

function pageFromHash() {
  const value = window.location.hash.replace(/^#\/?/, '').split('?')[0];
  return VALID_PAGES.has(value) ? value : 'dashboard';
}

function initials(name) {
  return String(name || '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('');
}

export default function App() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [faceStudent, setFaceStudent] = useState('');
  const [teacher, setTeacher] = useState(null);
  const [localAccess, setLocalAccess] = useState(false);
  const [startupError, setStartupError] = useState('');
  const [authLoading, setAuthLoading] = useState(true);
  const [page, setPage] = useState(pageFromHash);
  const [liveSessionId, setLiveSessionId] = useState(null);

  useEffect(() => {
    api.get('/auth/me')
      .then(({ data }) => {
        setTeacher(data.teacher);
        setLocalAccess(data.localAccess);
      })
      .catch((error) => {
        if (error.response?.status !== 401) setStartupError(getErrorMessage(error));
      })
      .finally(() => setAuthLoading(false));
  }, []);

  useEffect(() => {
    const onUnauthorized = () => {
      setTeacher(null);
      setLiveSessionId(null);
    };
    window.addEventListener('sa:unauthorized', onUnauthorized);
    return () => window.removeEventListener('sa:unauthorized', onUnauthorized);
  }, []);

  useEffect(() => {
    const onHashChange = () => {
      const next = pageFromHash();
      setPage(next);
      setMenuOpen(false);
      if (next !== 'live' && next !== 'attendance') setLiveSessionId(null);
      if (next !== 'faces') setFaceStudent('');
      window.scrollTo({ top: 0 });
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const navigate = useCallback((next) => {
    if (!VALID_PAGES.has(next)) return;
    setMenuOpen(false);
    if (next === 'attendance') setLiveSessionId(null);
    const target = `#/${next}`;
    if (window.location.hash === target) setPage(next);
    else window.location.hash = target;
    window.scrollTo({ top: 0 });
  }, []);

  const openLive = useCallback((sessionId) => {
    setLiveSessionId(sessionId);
    if (window.location.hash !== '#/attendance') window.location.hash = '#/attendance';
    window.scrollTo({ top: 0 });
  }, []);

  async function handleLogin(email, password) {
    try {
      const response = await api.post('/auth/login', { email, password });
      setTeacher(response.data.teacher);
      navigate('dashboard');
    } catch (error) {
      throw new Error(getErrorMessage(error, 'Login failed'));
    }
  }

  async function handleLogout() {
    try {
      await api.post('/auth/logout');
    } catch {
      // Clearing local state is still correct if the server is unreachable.
    }
    setTeacher(null);
    setLiveSessionId(null);
    window.location.hash = '#/dashboard';
  }

  if (authLoading) {
    return <div className="app-loading"><Spinner label="Loading Smart Attendance..." /></div>;
  }

  if (startupError) {
    return <div className="app-loading"><div role="alert">
      <p>{startupError}</p>
      <button className="btn btn-primary" onClick={() => window.location.reload()}>Retry</button>
    </div></div>;
  }

  if (!teacher) {
    return <Login onLogin={handleLogin} />;
  }

  let content;
  switch (page) {
    case 'students':
      content = <Students registerFace={(id) => { setFaceStudent(String(id)); navigate('faces'); }} />;
      break;
    case 'faces':
      content = <FaceRegistration initialStudentId={faceStudent} />;
      break;
    case 'classes':
      content = <Classes teacher={teacher} />;
      break;
    case 'attendance':
    case 'live':
      content = liveSessionId
        ? <LiveAttendance sessionId={liveSessionId} navigate={navigate} />
        : <StartAttendance navigate={navigate} openLive={openLive} />;
      break;
    case 'history':
    case 'reports':
    case 'records':
      content = <Reports tab={page === 'reports' ? 'summary' : page} />;
      break;
    case 'settings':
      content = <Settings teacher={teacher} localAccess={localAccess} />;
      break;
    case 'dashboard':
    default:
      content = <Dashboard navigate={navigate} openLive={openLive} />;
  }

  const active = page === 'live' ? 'attendance' : ['reports', 'records'].includes(page) ? 'history' : page;
  return (
    <>
      <header className="masthead" onKeyDown={(e) => { if (e.key === 'Escape') setMenuOpen(false); }}>
        <div className="masthead-inner">
          <a className="brand" href="#/dashboard" onClick={() => setMenuOpen(false)}>
            <span className="brand-mark"><Icon name="check" size={19} /></span> Smart Attendance
          </a>
          <button type="button" className="btn btn-secondary menu-toggle" aria-expanded={menuOpen}
            aria-controls="navigation" onClick={() => setMenuOpen(!menuOpen)}>{menuOpen ? 'Close' : 'Menu'}</button>
          <nav id="navigation" aria-label="Main navigation" className={menuOpen ? 'open' : ''}>
            {Object.entries(navigation).map(([key, label]) => (
              <a key={key} href={'#/' + key} aria-current={active === key ? 'page' : undefined}
                onClick={() => setMenuOpen(false)}>{label}</a>
            ))}
          </nav>
          <div className="account">
            <a href="#/settings" className="avatar" aria-label={teacher.full_name + ', settings'} title={teacher.full_name}>{initials(teacher.full_name)}</a>
            {!localAccess && <button className="link-button" onClick={handleLogout}>Sign out</button>}
          </div>
        </div>
      </header>
      <main className="content-area">{content}</main>
    </>
  );
}
