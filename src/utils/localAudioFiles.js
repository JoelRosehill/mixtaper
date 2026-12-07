export const SUPPORTED_AUDIO_EXTENSIONS = [
  'mp3', 'wav', 'wave', 'flac', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'webm', 'mp4', 'aif', 'aiff',
];

export const LOCAL_AUDIO_ACCEPT = [
  'audio/*',
  ...SUPPORTED_AUDIO_EXTENSIONS.map(extension => `.${extension}`),
].join(',');

const getExtension = filename => {
  const match = String(filename || '').toLowerCase().match(/\.([^.]+)$/);
  return match?.[1] || '';
};

export const isPotentialAudioFile = file => {
  if (!file || String(file.name || '').startsWith('.')) return false;
  return String(file.type || '').startsWith('audio/')
    || SUPPORTED_AUDIO_EXTENSIONS.includes(getExtension(file.name));
};

export const prepareLocalAudioFiles = fileList => {
  const files = Array.from(fileList || []);
  const accepted = files
    .filter(isPotentialAudioFile)
    .sort((left, right) => {
      const leftPath = left.webkitRelativePath || left.name;
      const rightPath = right.webkitRelativePath || right.name;
      return leftPath.localeCompare(rightPath, undefined, { numeric: true, sensitivity: 'base' });
    });

  return {
    accepted,
    rejected: files.filter(file => !isPotentialAudioFile(file)),
  };
};

export const getLocalAudioMetadata = file => {
  const withoutExtension = String(file?.name || 'Untitled track').replace(/\.[^.]+$/, '');
  const withoutTrackNumber = withoutExtension.replace(/^\s*\d{1,3}[\s._-]+/, '').trim();
  const artistAndTitle = withoutTrackNumber.match(/^(.+?)\s+-\s+(.+)$/);

  if (artistAndTitle) {
    return { artists: artistAndTitle[1].trim(), title: artistAndTitle[2].trim() };
  }

  return { artists: '', title: withoutTrackNumber || withoutExtension };
};

export const getSelectedFolderName = files => {
  const relativePath = files[0]?.webkitRelativePath;
  return relativePath?.split('/').filter(Boolean)[0] || '';
};
