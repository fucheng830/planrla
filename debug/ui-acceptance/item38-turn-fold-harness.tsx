// Item 38 acceptance harness: renders the real chat pane against synthetic, non-user data.
import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import type { VListHandle } from 'virtua';

import ChatMessagesPane from '../../packages/chat/src/components/chat/view/subcomponents/ChatMessagesPane';
import MessageComponent from '../../packages/chat/src/components/chat/view/subcomponents/MessageComponent';
import type { ChatMessage } from '../../packages/chat/src/components/chat/types/types';
import type { Project } from '../../packages/chat/src/types/app';
import { buildTurnEditSummaries } from '../../packages/chat/src/components/chat/utils/turnEditSummary';
import zhChat from '../../packages/chat/src/i18n/locales/zh-CN/chat.json';

import '../../src/index.css';
import '../../src/design-system/workbench.css';
import '../../src/design-system/motion.css';
import '../../src/design-system/markdown.css';

void i18next.use(initReactI18next).init({
  lng: 'zh-CN',
  fallbackLng: 'zh-CN',
  resources: { 'zh-CN': { chat: zhChat } },
  interpolation: { escapeValue: false },
  react: { useSuspense: false },
});

const baseTime = Date.now() - 120_000;
const timestamp = (offset: number) => new Date(baseTime + offset).toISOString();
let messageId = 0;
function message(type: string, content: string, extra: Partial<ChatMessage> = {}, offset = 0): ChatMessage {
  messageId += 1;
  return { id: `demo-${messageId}`, type, content, timestamp: timestamp(offset), ...extra } as ChatMessage;
}
const user = (content: string, offset: number) => message('user', content, {}, offset);
const assistant = (content: string, offset: number) => message('assistant', content, {}, offset);
const tool = (toolName: string, offset: number, input: Record<string, string>) => message('assistant', '', {
  isToolUse: true,
  toolName,
  toolId: `demo-tool-${messageId + 1}`,
  toolInput: JSON.stringify(input),
  toolResult: { content: 'Completed successfully', isError: false },
}, offset);

const completedMessages: ChatMessage[] = [
  user('请检查这个小模块并总结改动。', 0),
  assistant('我先快速查看入口和相关实现。', 2_000),
  tool('Bash', 5_000, { command: 'ls packages/chat/src/components/chat' }),
  tool('Bash', 18_000, { command: 'git status --short' }),
  tool('Grep', 36_000, { pattern: 'ChatMessagesPane', path: 'packages/chat/src' }),
  tool('Read', 50_000, { file_path: 'packages/chat/src/components/chat/view/ChatInterface.tsx' }),
  tool('Read', 70_000, { file_path: 'packages/chat/src/components/chat/view/turnGrouping.ts' }),
  tool('Edit', 100_000, { file_path: 'packages/chat/src/components/chat/view/ChatMessagesPane.tsx', old_string: 'before', new_string: 'after' }),
  assistant('检查完成。主要入口、消息流和折叠行为都已核对。', 134_000),
];
const followupMessages: ChatMessage[] = [
  user('请整理这段实现。', 0),
  assistant('我已定位到关键组件，正在核对调用关系。', 2_000),
  user('也请特别确认 Read 工具分组。', 12_000),
  tool('Read', 22_000, { file_path: 'packages/chat/src/components/chat/view/turnGrouping.ts' }),
  assistant('收到，我会一并检查 Read 类别。', 35_000),
];

const emptyDiff = () => [];
const noop = () => {};
const demoProject = { id: 'turn-fold-demo', name: 'Turn fold demo' } as Project;

type Scenario = 'completed' | 'followup' | 'disabled';
type HarnessWindow = Window & {
  __setScenario?: (scenario: Scenario) => void;
  __setDark?: (enabled: boolean) => void;
};

function RawTranscript({ messages }: { messages: ChatMessage[] }) {
  const editSummaries = buildTurnEditSummaries(messages);
  return (
    <div className="h-full overflow-y-auto px-3 py-3">
      {messages.map((current, index) => (
        <div key={String(current.id)} className="mx-auto mb-3 w-full max-w-3xl">
          <MessageComponent
            message={current}
            prevMessage={messages[index - 1] ?? null}
            nextMessage={messages[index + 1] ?? null}
            createDiff={emptyDiff}
            selectedProject={demoProject}
            provider="claude"
            showThinking
            turnEditSummary={editSummaries.get(index)}
          />
        </div>
      ))}
    </div>
  );
}

function Harness() {
  const [scenario, setScenario] = useState<Scenario>('completed');
  const [dark, setDark] = useState(false);
  const messages = scenario === 'followup' ? followupMessages : completedMessages;
  const isProcessing = scenario === 'followup';

  useEffect(() => {
    const harnessWindow = window as HarnessWindow;
    harnessWindow.__setScenario = setScenario;
    harnessWindow.__setDark = setDark;
    document.documentElement.classList.toggle('dark', dark);
  }, [dark]);

  const transcript = scenario === 'disabled' ? (
    <RawTranscript messages={completedMessages} />
  ) : (
    <ChatMessagesPane
      key={scenario}
      scrollContainerRef={React.createRef<HTMLDivElement>()}
      virtuaRef={React.createRef<VListHandle>()}
      onWheel={noop}
      onTouchMove={noop}
      isLoadingSessionMessages={false}
      isProcessing={isProcessing}
      processingStartedAtMs={isProcessing ? Date.parse(String(messages[1]?.timestamp)) : undefined}
      lastRunAborted={false}
      hasPendingPermissions={false}
      onAbortSession={noop}
      chatMessages={messages}
      selectedSession={null}
      currentSessionId="turn-fold-demo"
      provider="claude"
      setProvider={noop}
      textareaRef={React.createRef<HTMLTextAreaElement>()}
      claudeModel="opus"
      setClaudeModel={noop}
      cursorModel=""
      setCursorModel={noop}
      codexModel=""
      setCodexModel={noop}
      geminiModel=""
      setGeminiModel={noop}
      opencodeModel=""
      setOpenCodeModel={noop}
      kimiModel=""
      setKimiModel={noop}
      providerModelCatalog={{}}
      providerModelsLoading={false}
      isLoadingMoreMessages={false}
      hasMoreMessages={false}
      totalMessages={messages.length}
      sessionMessagesCount={messages.length}
      visibleMessageCount={messages.length}
      visibleMessages={messages}
      loadEarlierMessages={noop}
      loadAllMessages={noop}
      allMessagesLoaded
      isLoadingAllMessages={false}
      loadAllJustFinished={false}
      showLoadAllOverlay={false}
      createDiff={emptyDiff}
      onGrantToolPermission={() => ({ success: true })}
      showThinking
      selectedProject={demoProject}
    />
  );

  return (
    <I18nextProvider i18n={i18next}>
      <div className="flex h-screen flex-col bg-background text-foreground">
        <header className="flex h-12 shrink-0 items-center gap-3 border-b border-border px-5 text-sm">
          <strong>Planrla</strong>
          <span className="text-muted-foreground">回合级折叠验收 · {scenario === 'disabled' ? 'TURN_FOLD_ENABLED=false' : scenario}</span>
        </header>
        <main className="flex min-h-0 flex-1">{transcript}</main>
        <footer className="flex h-10 shrink-0 items-center border-t border-border px-5 text-xs text-muted-foreground">
          仅使用合成示例内容 · 不连接或修改会话数据
        </footer>
      </div>
    </I18nextProvider>
  );
}

createRoot(document.getElementById('root')!).render(<Harness />);
