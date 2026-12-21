import { useEffect, useState } from 'react';
import { INSTITUTIONS } from '../constants/institutions';
import { resolveDirectory } from '../constants/directoryReview';
import { api } from '../lib/api';

export function useDirectory() {
  const [items, set] = useState(INSTITUTIONS);
  useEffect(() => {
    let live = true;
    const load = () =>
      api
        .get('/directory/published')
        .then((rows) => {
          if (live) set(resolveDirectory(INSTITUTIONS, rows));
        })
        .catch(() => {
          if (live) set(INSTITUTIONS);
        });
    load();
    window.addEventListener('focus', load);
    return () => {
      live = false;
      window.removeEventListener('focus', load);
    };
  }, []);
  return items;
}
