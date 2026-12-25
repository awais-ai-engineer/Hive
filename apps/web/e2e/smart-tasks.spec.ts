import { expect, test } from '@playwright/test';
import { makeSpace, mockApi } from './fixtures';
import type { Task } from '../src/lib/tasks';

test('smart task origins are visible and ambiguous requests require explicit assignee review', async ({ page }) => {
  const studio = makeSpace('studio','Studio Team','work');
  const alice = { id: 'alice', username: 'alice', avatar_url: null, display_name: 'Alice' };
  const bob = { id: 'bob', username: 'bob', avatar_url: null, display_name: 'Bob' };
  const now = '2026-12-25T12:00:00Z';
  const base: Task = { id: 'auto', title: 'Test the dashboard', notes: '', status: 'open', priority: null, due_at: null,
    completed_at: null, created_by: bob, assignee: alice, channel_id: 'studio-channel',
    place: { id: 'studio-channel', kind: 'channel', name: 'general', space: { id: 'studio', slug: 'studio', name: 'Studio Team' }, participants: null },
    source_message_id: 'huddle-1', capture_kind: 'huddle', needs_review: false, due_hint: 'Friday', position: 0, created_at: now, updated_at: now };
  const review: Task = { ...base, id: 'review', title: 'Review the report', created_by: alice, assignee: null, source_message_id: 'msg-1', capture_kind: 'chat', needs_review: true, due_hint: null };
  let active = [base, review];
  let confirmed: unknown = null;
  await mockApi(page,[studio],true);
  await page.route('**/api/tasks**', async route => {
    const path = new URL(route.request().url());
    if (path.pathname.endsWith('/summary')) return route.fulfill({ json: {due_count: 0} });
    if (path.pathname.endsWith('/assignees')) return route.fulfill({ json: [alice, bob] });
    if (route.request().method() === 'PATCH') {
      confirmed = route.request().postDataJSON();
      active = active.filter(task => task.id !== 'review');
      return route.fulfill({ json: { ...review, needs_review: false, assignee: bob } });
    }
    return route.fulfill({ json: path.searchParams.get('scope') === 'mine' ? active : [] });
  });
  await page.goto('/home?view=todos');
  await expect(page.getByText('Auto-captured · Huddle')).toBeVisible();
  await expect(page.getByText('Due: Friday')).toBeVisible();
  await page.getByRole('button',{ name: 'Review the report' }).click();
  await expect(page.getByRole('button',{ name: 'Confirm task' })).toBeDisabled();
  await expect(page.getByRole('link',{ name: 'Open source message' })).toHaveAttribute('href',/m=msg-1/);
  await page.getByRole('combobox',{ name: 'Suggested task assignee' }).click();
  await page.getByRole('option',{name:'bob',exact:true}).click();
  await page.getByRole('button',{ name: 'Confirm task' }).click();
  await expect.poll(() => confirmed).toMatchObject({ confirm_capture: true, assignee_id: 'bob', title: 'Review the report' });
  await expect(page.getByText('Needs review · 1')).toHaveCount(0);
});
