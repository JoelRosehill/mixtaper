import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle, Check, CheckCircle2, FolderPlus, Library, Loader2, Music2,
  Pencil, Plus, RefreshCw, Trash2, Upload, X,
} from 'lucide-react';
import { getLocalAudioMetadata, LOCAL_AUDIO_ACCEPT, prepareLocalAudioFiles } from '../utils/localAudioFiles';

const finishedPhases = new Set(['complete', 'partial', 'failed']);
const apiBase = process.env.REACT_APP_API_URL || `${window.location.protocol}//${window.location.hostname}:3001`;

async function apiRequest(path, options = {}) {
  const response = await fetch(`${apiBase}${path}`, options);
  const result = response.status === 204 ? null : await response.json();
  if (!response.ok) throw new Error(result?.error || 'The playlist could not be updated.');
  return result;
}

function TrackList({ project, editingTrack, busyKey, onBeginEdit, onCancelEdit, onSaveEdit, onDeleteTrack }) {
  if (!project.tracks?.length) {
    return <div className="playlist-empty-tracks">No songs yet. Use <strong>Add songs</strong> to build this playlist.</div>;
  }

  return (
    <div className="import-track-list">
      {project.tracks.map((track, index) => {
        const isEditing = editingTrack?.projectId === project.id && editingTrack.index === index;
        const trackKey = `${project.id}-${track.audioPath || track.spotifyUrl || track.title}-${index}`;
        return (
          <div className={`import-track ${isEditing ? 'editing' : ''}`} key={trackKey}>
            <span className="import-track-number">{index + 1}</span>
            {isEditing ? (
              <form className="track-edit-form" onSubmit={event => onSaveEdit(event, project.id, index)}>
                <label>
                  <span>Song name</span>
                  <input autoFocus value={editingTrack.title} onChange={event => onBeginEdit({ ...editingTrack, title: event.target.value })} required />
                </label>
                <label>
                  <span>Artist</span>
                  <input value={editingTrack.artists} onChange={event => onBeginEdit({ ...editingTrack, artists: event.target.value })} required />
                </label>
                <div className="inline-edit-actions">
                  <button type="submit" disabled={busyKey === `track-${project.id}-${index}`}><Check size={14} /> Save</button>
                  <button type="button" onClick={onCancelEdit}><X size={14} /> Cancel</button>
                </div>
              </form>
            ) : (
              <>
                <div className="import-track-copy">
                  <strong>{track.title}</strong>
                  <span>{track.artists || 'Unknown artist'}</span>
                </div>
                <span className={`audio-state ${track.audioAvailable ? 'ready' : ''}`}>
                  {track.audioAvailable ? <CheckCircle2 size={14} aria-hidden="true" /> : null}
                  {track.audioAvailable ? 'Ready' : 'Metadata only'}
                </span>
                <div className="track-manage-actions">
                  <button type="button" onClick={() => onBeginEdit({ projectId: project.id, index, title: track.title, artists: track.artists || '' })} aria-label={`Rename ${track.title}`}><Pencil size={13} /> Edit</button>
                  <button type="button" className="danger-action" onClick={() => onDeleteTrack(project, track, index)} disabled={busyKey === `track-${project.id}-${index}`} aria-label={`Remove ${track.title} from ${project.name}`}><Trash2 size={13} /> Remove</button>
                </div>
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

export default function SpotifyImporter({ onLoadPlaylist, isLoadingPlaylist }) {
  const [url, setUrl] = useState('');
  const [spotifyName, setSpotifyName] = useState('');
  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [projects, setProjects] = useState([]);
  const [job, setJob] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busyKey, setBusyKey] = useState('');
  const [renamingProject, setRenamingProject] = useState(null);
  const [editingTrack, setEditingTrack] = useState(null);

  const refreshProjects = useCallback(async () => {
    setProjects(await apiRequest('/api/playlists'));
  }, []);

  useEffect(() => {
    refreshProjects().catch(error => setError(error.message));
  }, [refreshProjects]);

  useEffect(() => {
    if (!job?.id || finishedPhases.has(job.phase)) return undefined;
    const timer = setInterval(async () => {
      try {
        const nextJob = await apiRequest(`/api/jobs/${job.id}`);
        setJob(nextJob);
        if (finishedPhases.has(nextJob.phase)) await refreshProjects();
      } catch (error) {
        setError(error.message);
        clearInterval(timer);
      }
    }, 1200);
    return () => clearInterval(timer);
  }, [job?.id, job?.phase, refreshProjects]);

  const runMutation = async (key, action, successMessage) => {
    setBusyKey(key);
    setError('');
    setNotice('');
    try {
      await action();
      await refreshProjects();
      if (successMessage) setNotice(successMessage);
      return true;
    } catch (error) {
      setError(error.message);
      return false;
    } finally {
      setBusyKey('');
    }
  };

  const createPlaylist = async event => {
    event.preventDefault();
    const name = newPlaylistName.trim();
    if (!name) return;
    const succeeded = await runMutation('create', () => apiRequest('/api/playlists/manual', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }),
    }), `${name} created. Add songs whenever you are ready.`);
    if (succeeded) setNewPlaylistName('');
  };

  const submitSpotify = async event => {
    event.preventDefault();
    setError('');
    setNotice('');
    setJob({ phase: 'queued', message: 'Starting import…', tracks: [] });
    try {
      const result = await apiRequest('/api/playlists', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url, name: spotifyName }),
      });
      setJob({ id: result.jobId, phase: 'queued', message: 'Starting import…', tracks: [] });
      setUrl('');
      setSpotifyName('');
    } catch (error) {
      setJob(null);
      setError(error.message);
    }
  };

  const saveProjectName = async event => {
    event.preventDefault();
    const name = renamingProject.name.trim();
    if (!name) return;
    const succeeded = await runMutation(`project-${renamingProject.id}`, () => apiRequest(`/api/playlists/${encodeURIComponent(renamingProject.id)}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }),
    }), `Playlist renamed to ${name}.`);
    if (succeeded) setRenamingProject(null);
  };

  const deleteProject = async project => {
    if (!window.confirm(`Delete “${project.name}” and every stored audio file in it? This cannot be undone.`)) return;
    await runMutation(`project-${project.id}`, () => apiRequest(`/api/playlists/${encodeURIComponent(project.id)}`, { method: 'DELETE' }), `${project.name} deleted.`);
  };

  const saveTrack = async (event, projectId, index) => {
    event.preventDefault();
    const title = editingTrack.title.trim();
    const artists = editingTrack.artists.trim();
    if (!title || !artists) return;
    const succeeded = await runMutation(`track-${projectId}-${index}`, () => apiRequest(`/api/playlists/${encodeURIComponent(projectId)}/tracks/${index}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title, artists }),
    }), `${title} updated.`);
    if (succeeded) setEditingTrack(null);
  };

  const deleteTrack = async (project, track, index) => {
    if (!window.confirm(`Remove “${track.title}” from “${project.name}”? Its stored audio file will also be deleted.`)) return;
    await runMutation(`track-${project.id}-${index}`, () => apiRequest(`/api/playlists/${encodeURIComponent(project.id)}/tracks/${index}`, { method: 'DELETE' }), `${track.title} removed from ${project.name}.`);
  };

  const addSongs = async (project, fileList) => {
    const { accepted, rejected } = prepareLocalAudioFiles(fileList);
    if (!accepted.length) {
      setError('No supported audio files were selected.');
      return;
    }

    setBusyKey(`upload-${project.id}`);
    setError('');
    setNotice(`Adding ${accepted.length} ${accepted.length === 1 ? 'song' : 'songs'} to ${project.name}…`);
    let uploaded = 0;
    let failed = rejected.length;
    for (const file of accepted) {
      const metadata = getLocalAudioMetadata(file);
      const query = new URLSearchParams({ filename: file.name, title: metadata.title, artists: metadata.artists || 'Unknown artist' });
      try {
        await apiRequest(`/api/playlists/${encodeURIComponent(project.id)}/tracks?${query}`, {
          method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file,
        });
        uploaded += 1;
      } catch {
        failed += 1;
      }
    }
    await refreshProjects();
    setBusyKey('');
    setNotice(`${uploaded} ${uploaded === 1 ? 'song' : 'songs'} added to ${project.name}${failed ? `; ${failed} ${failed === 1 ? 'file was' : 'files were'} skipped` : ''}.`);
  };

  return (
    <section className="spotify-importer playlist-manager" aria-labelledby="playlist-library-title">
      <div className="importer-heading">
        <div>
          <h2 id="playlist-library-title"><Library size={22} /> Playlist library</h2>
          <p>Create and maintain reusable playlists, then send any of them to the cassette sequencer.</p>
        </div>
        <button className="refresh-btn" type="button" onClick={() => refreshProjects().catch(error => setError(error.message))}><RefreshCw size={16} /> Refresh</button>
      </div>

      <form className="playlist-create-form" onSubmit={createPlaylist}>
        <FolderPlus size={20} aria-hidden="true" />
        <label>
          <span>New playlist name</span>
          <input value={newPlaylistName} onChange={event => setNewPlaylistName(event.target.value)} placeholder="Late-night cassette" maxLength="80" required />
        </label>
        <button className="import-btn" type="submit" disabled={busyKey === 'create'}>{busyKey === 'create' ? <Loader2 className="spin" size={17} /> : <Plus size={17} />} Create playlist</button>
      </form>

      <details className="spotify-import-disclosure">
        <summary>Import an existing Spotify playlist</summary>
        <form className="import-form" onSubmit={submitSpotify}>
          <label className="url-field"><span>Spotify playlist URL</span><input type="url" value={url} onChange={event => setUrl(event.target.value)} placeholder="https://open.spotify.com/playlist/…" required /></label>
          <label className="name-field"><span>Playlist name <em>optional</em></span><input value={spotifyName} onChange={event => setSpotifyName(event.target.value)} placeholder="Weekend set" /></label>
          <button className="import-btn" type="submit" disabled={Boolean(job && !finishedPhases.has(job.phase))}>{job && !finishedPhases.has(job.phase) ? <Loader2 className="spin" size={18} /> : <Plus size={18} />} Import</button>
        </form>
        <p className="usage-note">Only download audio you own or have permission to use. spotDL matches Spotify metadata to audio from YouTube.</p>
      </details>

      {error && <div className="import-alert error" role="alert"><AlertCircle size={18} /> {error}</div>}
      {notice && <div className="import-alert success" role="status"><CheckCircle2 size={18} /> {notice}</div>}

      {job && (
        <div className={`job-card ${job.phase}`}>
          <div className="job-status">
            {job.phase === 'failed' ? <AlertCircle size={19} /> : finishedPhases.has(job.phase) ? <CheckCircle2 size={19} /> : <Loader2 className="spin" size={19} />}
            <div><strong>{job.message}</strong><span>{job.phase === 'extracting' ? 'Reading playlist metadata' : job.phase === 'downloading' ? 'Saving audio into its project folder' : job.phase}</span></div>
          </div>
          {job.logs?.length > 0 && <code className="job-log">{job.logs[job.logs.length - 1]}</code>}
        </div>
      )}

      <div className="playlist-projects">
        {projects.length === 0 && !job ? (
          <div className="no-projects"><Music2 size={30} /><span>No playlists yet. Create one above and add your songs.</span></div>
        ) : projects.map(project => (
          <article className="playlist-project" key={project.id}>
            <div className="project-summary">
              <div className="project-icon"><Music2 size={20} /></div>
              <div className="project-identity">
                {renamingProject?.id === project.id ? (
                  <form className="project-rename-form" onSubmit={saveProjectName}>
                    <input autoFocus value={renamingProject.name} onChange={event => setRenamingProject({ ...renamingProject, name: event.target.value })} maxLength="80" required aria-label={`New name for ${project.name}`} />
                    <button type="submit" aria-label="Save playlist name"><Check size={14} /></button>
                    <button type="button" onClick={() => setRenamingProject(null)} aria-label="Cancel playlist rename"><X size={14} /></button>
                  </form>
                ) : <h3>{project.name}</h3>}
                <p>{project.tracks.length} {project.tracks.length === 1 ? 'song' : 'songs'} · {project.downloadedCount} audio-ready</p>
              </div>
              <span className={`status-pill ${project.status}`}>{project.status}</span>
              <div className="project-actions">
                <label className={`project-add-control ${busyKey === `upload-${project.id}` ? 'busy' : ''}`}>
                  {busyKey === `upload-${project.id}` ? <Loader2 className="spin" size={14} /> : <Upload size={14} />} Add songs
                  <input type="file" multiple accept={LOCAL_AUDIO_ACCEPT} disabled={Boolean(busyKey)} onChange={event => { addSongs(project, event.target.files); event.target.value = ''; }} aria-label={`Add songs to ${project.name}`} />
                </label>
                <button type="button" className="load-project-btn" disabled={project.downloadedCount === 0 || isLoadingPlaylist} onClick={() => onLoadPlaylist(project)}>{isLoadingPlaylist ? <Loader2 className="spin" size={15} /> : <Plus size={15} />} Mixer</button>
                <button type="button" onClick={() => setRenamingProject({ id: project.id, name: project.name })} aria-label={`Rename ${project.name}`}><Pencil size={14} /> Rename</button>
                <button type="button" className="danger-action" disabled={Boolean(busyKey)} onClick={() => deleteProject(project)} aria-label={`Delete ${project.name}`}><Trash2 size={14} /> Delete</button>
              </div>
            </div>
            <TrackList project={project} editingTrack={editingTrack} busyKey={busyKey} onBeginEdit={setEditingTrack} onCancelEdit={() => setEditingTrack(null)} onSaveEdit={saveTrack} onDeleteTrack={deleteTrack} />
          </article>
        ))}
      </div>
    </section>
  );
}
