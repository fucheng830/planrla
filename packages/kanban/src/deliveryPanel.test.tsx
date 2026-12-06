import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const taskDetailSource = readFileSync(new URL('./TaskDetailModal.tsx', import.meta.url), 'utf8');
const deliverablePanelSource = readFileSync(new URL('./DeliverablePanel.tsx', import.meta.url), 'utf8');

test('expanded delivered Kanban task details include the delivery acceptance panel', () => {
  assert.match(taskDetailSource, /task\.status === 'success'[\s\S]*?<DeliverablePanel/);
  assert.match(deliverablePanelSource, /getDeliveryDoc/);
  assert.match(deliverablePanelSource, /getDeliverySummary/);
  assert.match(deliverablePanelSource, /getTaskDiff/);
  assert.match(deliverablePanelSource, /acceptDelivery/);
  assert.match(deliverablePanelSource, /reworkDelivery/);
  assert.match(deliverablePanelSource, /验收通过并合并/);
  assert.match(deliverablePanelSource, /需要返工/);
});
