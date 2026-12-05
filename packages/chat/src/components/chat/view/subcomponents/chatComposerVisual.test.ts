import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const composerSource = readFileSync(new URL('./ChatComposer.tsx', import.meta.url), 'utf8');
const interfaceSource = readFileSync(new URL('../ChatInterface.tsx', import.meta.url), 'utf8');
const needsYouHookSource = readFileSync(new URL('../../hooks/useNeedsYouCount.ts', import.meta.url), 'utf8');
const promptInputSource = readFileSync(
  new URL('../../../../shared/view/ui/PromptInput.tsx', import.meta.url),
  'utf8',
);
const motionCssSource = readFileSync(
  new URL('../../../../../../../src/design-system/motion.css', import.meta.url),
  'utf8',
);

test('ChatComposer uses the approved container, textarea, and tool-rail geometry', () => {
  assert.match(composerSource, /max-w-\[46rem\]/);
  assert.match(composerSource, /className=\{`ds-composer-shell/);
  assert.match(composerSource, /px-\[14px\]\s+pt-3\s+pb-1\s+leading-\[1\.55\]/);
  assert.match(composerSource, /PromptInputFooter\s+className="gap-1\.5 border-0 px-2 pt-1\.5 pb-2"/);
  assert.match(composerSource, /PromptInputTools\s+className="gap-1\.5"/);
  assert.ok(
    /PromptInputSubmit[\s\S]*?className="h-7 w-7 rounded-full transition-transform[^\"]*shadow-none"/.test(composerSource),
    'primary send button stays 28px and shadow-free',
  );
  assert.match(promptInputSource, /'h-7 w-7 \[&_svg\]:size-4'/);
});

test('composer shell uses Planrla tokens and keeps focus, sizing, and needs-you glow states', () => {
  assert.match(
    motionCssSource,
    /\.ds-command-surface\.ds-composer-shell\s*\{[^}]*border-color:\s*hsl\(var\(--border\)\);[^}]*border-radius:\s*16px;[^}]*background:\s*hsl\(var\(--card\)\);[^}]*box-shadow:\s*none;/s,
  );
  assert.match(motionCssSource, /\.ds-command-surface\.ds-composer-shell:focus-within/);
  assert.match(motionCssSource, /\.ds-composer-glow\s*\{/);
  assert.match(motionCssSource, /field-sizing:\s*content/);
  assert.match(composerSource, /placeholder=\{placeholder\}/);
  assert.match(interfaceSource, /useNeedsYouCount/);
  assert.ok(/setSummaries\(\(previous\)\s*=>/.test(needsYouHookSource), 'live updates merge with the last confirmed summary');
  assert.match(needsYouHookSource, /15_000/);
  assert.match(composerSource, /needsYouCount\s*>\s*0/);
  assert.match(composerSource, /ds-composer-glow/);
});

test('composer visual changes preserve model, permission, attachment, command, token, send, and keyboard actions', () => {
  for (const pattern of [
    /<ModelSelectorPill/,
    /onClick=\{onModeSwitch\}/,
    /onClick=\{onOpenReferencePicker\}/,
    /onClick=\{openImagePicker\}/,
    /<VoiceInputButton/,
    /<CommandMenu/,
    /<TokenUsageSummary/,
    /<PromptInputSubmit/,
    /onKeyDown=\{onTextareaKeyDown\}/,
    /onPaste=\{onTextareaPaste\}/,
    /onInput=\{onTextareaInput\}/,
  ]) {
    assert.match(composerSource, pattern);
  }
});
