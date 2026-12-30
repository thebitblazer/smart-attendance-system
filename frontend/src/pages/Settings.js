import React, { useEffect, useState } from 'react';
import api, { getErrorMessage } from '../api';
import {
  Alert, Badge, Card, Field, PageHeader, Spinner,
} from '../components/ui';

export default function Settings({ teacher, localAccess }) {
  const [settings, setSettings] = useState(null);
  const [canEdit, setCanEdit] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [form, setForm] = useState({ face_match_threshold: 0.48, confirm_frames: 3, frame_skip: 2 });
  const [saving, setSaving] = useState(false);

  const [passwordForm, setPasswordForm] = useState({ current_password: '', new_password: '', confirm_password: '' });
  const [passwordError, setPasswordError] = useState('');
  const [passwordMessage, setPasswordMessage] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);

  useEffect(() => {
    api.get('/settings')
      .then((response) => {
        setSettings(response.data.settings);
        setCanEdit(response.data.can_edit);
        setForm({
          face_match_threshold: Number(response.data.settings.face_match_threshold),
          confirm_frames: Number(response.data.settings.confirm_frames),
          frame_skip: Number(response.data.settings.frame_skip),
        });
      })
      .catch((err) => setError(getErrorMessage(err, 'Could not load settings')))
      .finally(() => setLoading(false));
  }, []);

  async function saveSettings(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const response = await api.patch('/settings', {
        face_match_threshold: Number(form.face_match_threshold),
        confirm_frames: Number(form.confirm_frames),
        frame_skip: Number(form.frame_skip),
      });
      setSettings(response.data.settings);
      setMessage('Recognition settings saved. New sessions will use these values.');
    } catch (err) {
      setError(getErrorMessage(err, 'Could not save settings'));
    } finally {
      setSaving(false);
    }
  }

  async function changePassword(event) {
    event.preventDefault();
    setPasswordError('');
    setPasswordMessage('');
    if (passwordForm.new_password.length < 8) {
      setPasswordError('New password must be at least 8 characters.');
      return;
    }
    if (passwordForm.new_password !== passwordForm.confirm_password) {
      setPasswordError('New password and confirmation do not match.');
      return;
    }
    setPasswordBusy(true);
    try {
      await api.patch('/auth/password', {
        current_password: passwordForm.current_password,
        new_password: passwordForm.new_password,
      });
      setPasswordForm({ current_password: '', new_password: '', confirm_password: '' });
      setPasswordMessage('Password updated successfully.');
    } catch (err) {
      setPasswordError(getErrorMessage(err, 'Could not update password'));
    } finally {
      setPasswordBusy(false);
    }
  }

  if (loading) return <Spinner label="Loading settings..." />;

  return (
    <div>
      <PageHeader title="Settings" />

      {message && <Alert type="success" onClose={() => setMessage('')}>{message}</Alert>}
      {error && <Alert type="error" onClose={() => setError('')}>{error}</Alert>}

      <div className={localAccess ? undefined : 'two-column'}>
        <Card title="Teacher profile">
          <div className="profile-block">
            <div className="avatar large-avatar">{teacher.full_name.split(/\s+/).map((part) => part[0]).slice(0, 2).join('').toUpperCase()}</div>
            <div>
              <h3>{teacher.full_name}</h3>
              <p>{teacher.email}</p>
              <Badge tone={teacher.role === 'admin' ? 'info' : 'neutral'}>{teacher.role === 'admin' ? 'Administrator' : 'Teacher'}</Badge>
            </div>
          </div>
        </Card>

        {!localAccess && <Card title="Change password" subtitle="Use at least 8 characters.">
          {passwordError && <Alert type="error">{passwordError}</Alert>}
          {passwordMessage && <Alert type="success" onClose={() => setPasswordMessage('')}>{passwordMessage}</Alert>}
          <form onSubmit={changePassword} className="form-stack">
            <Field label="Current password" required>
              <input type="password" value={passwordForm.current_password} onChange={(event) => setPasswordForm({ ...passwordForm, current_password: event.target.value })} autoComplete="current-password" required />
            </Field>
            <div className="form-grid two">
              <Field label="New password" required>
                <input type="password" value={passwordForm.new_password} onChange={(event) => setPasswordForm({ ...passwordForm, new_password: event.target.value })} autoComplete="new-password" minLength={8} required />
              </Field>
              <Field label="Confirm new password" required>
                <input type="password" value={passwordForm.confirm_password} onChange={(event) => setPasswordForm({ ...passwordForm, confirm_password: event.target.value })} autoComplete="new-password" minLength={8} required />
              </Field>
            </div>
            <div className="form-actions">
              <button type="submit" className="btn btn-primary" disabled={passwordBusy}>{passwordBusy ? 'Updating...' : 'Update password'}</button>
            </div>
          </form>
        </Card>}
      </div>

      <details className="advanced">
        <summary>Advanced settings</summary>
      <Card
        title="Face recognition"
        subtitle={canEdit ? 'These values are applied when a new session starts. Tune carefully and test with real students.' : 'Only an administrator can change recognition settings.'}
      >
        <form onSubmit={saveSettings} className="form-grid">
          <Field
            label="Face match threshold"
            hint="Maximum allowed face distance (0.35–0.60). Lower is stricter. Default 0.48."
          >
            <input
              type="number"
              min="0.35"
              max="0.60"
              step="0.01"
              value={form.face_match_threshold}
              onChange={(event) => setForm({ ...form, face_match_threshold: event.target.value })}
              disabled={!canEdit}
              required
            />
          </Field>
          <Field label="Frames required for confirmation" hint="A student must match in this many recent processed frames before being marked present (2–5). Default 3.">
            <input
              type="number"
              min="2"
              max="5"
              step="1"
              value={form.confirm_frames}
              onChange={(event) => setForm({ ...form, confirm_frames: event.target.value })}
              disabled={!canEdit}
              required
            />
          </Field>
          <Field label="Process every Nth frame" hint="Higher values reduce CPU load but react slightly slower (1–5). Default 2.">
            <input
              type="number"
              min="1"
              max="5"
              step="1"
              value={form.frame_skip}
              onChange={(event) => setForm({ ...form, frame_skip: event.target.value })}
              disabled={!canEdit}
              required
            />
          </Field>
          <div className="form-actions">
            <button type="submit" className="btn btn-primary" disabled={!canEdit || saving}>
              {saving ? 'Saving...' : 'Save recognition settings'}
            </button>
            {settings && (
              <span className="inline-note">
                Active: threshold {Number(settings.face_match_threshold).toFixed(2)}, confirm {settings.confirm_frames} frames, skip {settings.frame_skip}
              </span>
            )}
          </div>
        </form>
      </Card>

      </details>

      <Card title="Privacy and recognition">
        <div className="privacy">
          <p>Register faces only with consent. Students may request deletion or choose manual attendance.</p>
          <p>Only encrypted face templates are saved. Photos and video stay in memory. Recognition is limited to students enrolled in the selected class.</p>
          <p><strong>Review uncertain matches.</strong> The camera cannot detect spoofing with a photograph. Poor light, face coverings and distance can affect accuracy. Use manual marking or a documented correction when needed.</p>
        </div>
      </Card>
    </div>
  );
}
