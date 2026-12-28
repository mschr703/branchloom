import { useState, useEffect } from 'react';

export function useStudioExtension() {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let epoch = 0;
    async function read() {
      const current = ++epoch;
      setEnabled(false);
      if (!window.studio.extensionCatalog) return;
      try {
        const entries = await window.studio.extensionCatalog();
        if (epoch === current) setEnabled(entries.some(entry => entry.id === 'studio-models' && entry.enabled));
      } catch { /* Optional extensions stay hidden until confirmed. */ }
    }
    const refresh = (event: Event) => {
      if (!(event instanceof CustomEvent) || event.detail == null || event.detail === 'studio-models') void read();
    };
    void read();
    window.addEventListener('branchloom:extensions-changed', refresh);
    return () => { epoch++; window.removeEventListener('branchloom:extensions-changed', refresh); };
  }, []);
  return enabled;
}
