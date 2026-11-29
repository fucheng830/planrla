import assert from 'node:assert/strict';
import test from 'node:test';

import { getSidebarRailBorderClass } from './sidebarRailLayout';

test('workbench tabs use the outer sidebar edge instead of a duplicate rail divider', () => {
  assert.equal(getSidebarRailBorderClass('overview'), 'border-r-0');
  assert.equal(getSidebarRailBorderClass('inbox'), 'border-r-0');
  assert.equal(getSidebarRailBorderClass('chat'), 'border-r border-workbench-border');
});
