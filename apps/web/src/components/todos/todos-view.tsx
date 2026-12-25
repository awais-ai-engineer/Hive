'use client';

import { SegmentedShifter } from '../ui/liquid-shifter';



import { useState } from 'react';
import type { TaskScope } from '../../lib/tasks';
import { TodoList } from './todo-list';
import { TasksBoard } from './tasks-board';
import { loadSetting, saveSetting } from '../../lib/home';

const TABS: { scope: TaskScope; label: string; title: string; text: string }[] = [
  { scope: 'mine', label: 'My to-dos', title: 'You are all caught up', text: 'Add a to-do above, or turn any chat message into one from its menu.' },
  { scope: 'assigned_by_me', label: 'Assigned by me', title: 'Nothing assigned to others', text: 'To-dos you hand to other people show up here. Open a channel, go to its To-dos tab, and assign one.' },
  { scope: 'done', label: 'Done', title: 'No finished to-dos yet', text: 'Tick a to-do off and it moves here.' },
];

/** The To-dos screen: my to-dos, ones I assigned, and finished ones. */
export function TodosView({ userId }: { userId: string }) {
  const [scope, setScope] = useState<TaskScope>('mine');
  const [layout, setLayout] = useState<'board' | 'list'>(() => loadSetting<'board' | 'list'>('hive:tasks-layout', 'board'));
  const tab = TABS.find(item => item.scope === scope)!;
  const choose = (next: 'board' | 'list') => { setLayout(next); saveSetting('hive:tasks-layout', next); };
  const switcher = <SegmentedShifter className="ml-auto" label="Layout" current={layout} onTab={choose}
    items={[{value:'board',label:'Board'},{value:'list',label:'List'}]} />;
  if (layout === 'board') return <div className="flex min-h-0 flex-1 flex-col"><div className="mb-2 flex">{switcher}</div><TasksBoard userId={userId} /></div>;
  return <div className="min-h-0 flex-1 overflow-y-auto">
    <div className="mx-auto mb-2 flex max-w-3xl">{switcher}</div>
    <SegmentedShifter className="mx-auto mb-4 max-w-3xl" label="To-do lists" current={scope} onTab={setScope}
      items={TABS.map(item=>({value:item.scope,label:item.label}))} />
    <TodoList key={scope} scope={scope} userId={userId} emptyTitle={tab.title} emptyText={tab.text} />
  </div>;
}
