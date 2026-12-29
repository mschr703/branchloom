import { expect, it, vi } from 'vitest';
import { discussDesign } from '../../src/main/design-discussion';
import { approvedDesignContext, decideDesignGuide, designGuide } from '../../src/main/design-guide';
import { DesignChecks } from '../../src/main/design-check';
import { DesignReviews, latestReview } from '../../src/main/design-reviews';
import { finishedCard, put } from './finished-card';

it.skipIf(process.env.JARVIS_STUDIO_LIVE_CODEX !== '1')('reviews the concrete change against a confirmed design suggestion and retires it on revocation', async () => {
  const card = finishedCard({ title: 'Checkout', description: 'Style the payment button.' });
  const { projectId, cardId, agentId, store } = card, key = { projectId, workspaceId: null };
  const reviews = new DesignReviews(store, {}), checks = new DesignChecks(store, reviews);
  try {
    store.saveWorkflowAgentSettings({ agentId, model: null, effort: null });
    await discussDesign(store, { ...key, expectedRevision: 0, draft: { text: '', requestScreenshot: false },
      question: 'Propose this single rule for our project. Every payment button must have a border-radius of exactly 0px. Keep the required CSS value explicit.' });
    expect(approvedDesignContext(store, projectId)).toBe('');
    expect(designGuide(store, projectId).draft.text).toMatch(/0\s*px/i);
    decideDesignGuide(store, { ...key, expectedRevision: 1, action: 'approve' });
    expect(approvedDesignContext(store, projectId)).toContain('0');
    await card.run(cwd => put(cwd, 'page.css', '.payment-button { border-radius: 48px; }\n'));
    const { revision, settings } = await checks.handle({ projectId, action: 'settings' });
    await checks.handle({ action:'save', projectId, revision, settings, reviewer:{ agentId, model:null, effort:null } });
    await checks.handle({ action:'review', projectId, cardId, language:'en' });
    const read = () => latestReview(store.db, cardId, 'design');
    await vi.waitFor(() => expect(read()?.state).not.toBe('running'), { interval: 250, timeout: 160_000 });
    expect(read()).toMatchObject({ state:'done', guidance:{ rules:2, style:null, current:true }, answer:{ verdict:'improve' } });
    expect(JSON.stringify(read()?.answer)).toMatch(/radius|corner|48px/i);
    expect((await checks.handle({ projectId, cardId, action:'card' })).review?.current).toBe(true);
    decideDesignGuide(store, { ...key, action:'revoke', expectedRevision:2 });
    expect(read()).toMatchObject({ current:false, guidance:{ rules:2, current:false } });
  } finally { reviews.dispose(); card.remove(); }
}, 300_000);
