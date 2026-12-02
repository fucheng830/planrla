// REQ-063: 员工代理名册管理卡(项目设置 → agents → workers 分类)。
// 项目下拉选项目 → 名册列表 + 新建表单(name/description/prompt/model/tools)。
// 仅 claude 项目可派工,但名册管理本身不限 provider——由 dispatch 时校验。
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Bot, Plus, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Button, Input } from '../../../../../../shared/view/ui';
import { authenticatedFetch } from '../../../../../../utils/api';
import type { SettingsProject } from '../../../../types/types';

type ProjectAgent = {
  id: string;
  name: string;
  description: string;
  prompt: string;
  tools: string[] | null;
  model: string | null;
  provider_session_id: string | null;
};

const emptyForm = { name: '', description: '', prompt: '', model: '', tools: '' };

export default function AgentWorkersSection({ projects }: { projects: SettingsProject[] }) {
  const { t } = useTranslation('settings');
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [agents, setAgents] = useState<ProjectAgent[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [busy, setBusy] = useState(false);

  const projectOptions = useMemo(
    () =>
      projects.map((project) => ({
        // SettingsProject.name is populated from the DB projectId by
        // normalizeProjectForSettings (same mapping as MCP/skills sections).
        projectId: project.name,
        displayName: project.displayName || project.name,
      })),
    [projects],
  );

  const loadAgents = useCallback(async (projectId: string) => {
    if (!projectId) {
      setAgents([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await authenticatedFetch(`/api/projects/${encodeURIComponent(projectId)}/agents`);
      const body = (await res.json()) as { data?: { agents?: ProjectAgent[] } };
      setAgents(body.data?.agents ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!selectedProjectId && projectOptions.length > 0) {
      setSelectedProjectId(projectOptions[0].projectId);
    }
  }, [projectOptions, selectedProjectId]);

  useEffect(() => {
    void loadAgents(selectedProjectId);
  }, [selectedProjectId, loadAgents]);

  const createAgent = async () => {
    if (!selectedProjectId || !form.name.trim() || !form.prompt.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const tools = form.tools
        .split(',')
        .map((tool) => tool.trim())
        .filter(Boolean);
      const res = await authenticatedFetch(`/api/projects/${encodeURIComponent(selectedProjectId)}/agents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name.trim(),
          description: form.description.trim(),
          prompt: form.prompt,
          model: form.model.trim() || null,
          tools: tools.length > 0 ? tools : null,
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { message?: string } | null;
        throw new Error(body?.message ?? `HTTP ${res.status}`);
      }
      setForm(emptyForm);
      setShowForm(false);
      await loadAgents(selectedProjectId);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const deleteAgent = async (agentId: string) => {
    if (!selectedProjectId) return;
    setBusy(true);
    try {
      await authenticatedFetch(
        `/api/projects/${encodeURIComponent(selectedProjectId)}/agents/${encodeURIComponent(agentId)}`,
        { method: 'DELETE' },
      );
      await loadAgents(selectedProjectId);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Bot className="h-5 w-5" />
          <h3 className="text-lg font-semibold">{t('agents.workers.title', '员工代理')}</h3>
        </div>
        <Button size="sm" disabled={!selectedProjectId} onClick={() => setShowForm(!showForm)}>
          <Plus className="mr-1 h-4 w-4" />
          {t('agents.workers.addButton', '新增')}
        </Button>
      </div>

      <p className="mb-3 text-sm text-muted-foreground">
        {t(
          'agents.workers.description',
          '员工代理:为主 Agent 配置可派工的持久助手(角色+记忆跨派工保留)。仅 Claude 项目可派工。',
        )}
      </p>

      {projectOptions.length === 0 ? (
        <p className="text-sm italic text-muted-foreground">{t('agents.workers.noProjects', '暂无项目')}</p>
      ) : (
        <label className="mb-4 flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">{t('agents.workers.projectLabel', '项目')}</span>
          <select
            className="rounded border bg-background px-2 py-1 text-sm"
            value={selectedProjectId}
            onChange={(event) => setSelectedProjectId(event.target.value)}
          >
            {projectOptions.map((option) => (
              <option key={option.projectId} value={option.projectId}>
                {option.displayName}
              </option>
            ))}
          </select>
        </label>
      )}

      {error && <p className="mb-3 text-sm text-red-600 dark:text-red-400">{error}</p>}

      {showForm && selectedProjectId && (
        <div className="mb-4 space-y-3 rounded-lg border bg-card p-4">
          <Input
            placeholder={t('agents.workers.form.namePlaceholder', '名字(如 1号员工)')}
            value={form.name}
            onChange={(event) => setForm({ ...form, name: event.target.value })}
          />
          <Input
            placeholder={t('agents.workers.form.descriptionPlaceholder', '描述(主 Agent 何时派给它)')}
            value={form.description}
            onChange={(event) => setForm({ ...form, description: event.target.value })}
          />
          <textarea
            className="min-h-[80px] w-full rounded border bg-background px-3 py-2 text-sm"
            placeholder={t('agents.workers.form.promptPlaceholder', '角色系统提示词')}
            value={form.prompt}
            onChange={(event) => setForm({ ...form, prompt: event.target.value })}
          />
          <Input
            placeholder={t('agents.workers.form.modelPlaceholder', '模型(留空=继承主 Agent)')}
            value={form.model}
            onChange={(event) => setForm({ ...form, model: event.target.value })}
          />
          <Input
            placeholder={t('agents.workers.form.toolsPlaceholder', '工具白名单(逗号分隔,留空=继承)')}
            value={form.tools}
            onChange={(event) => setForm({ ...form, tools: event.target.value })}
          />
          <div className="flex gap-2">
            <Button onClick={() => void createAgent()} disabled={busy}>
              {t('agents.workers.form.addButton', '创建')}
            </Button>
            <Button variant="outline" onClick={() => setShowForm(false)}>
              {t('agents.workers.form.cancelButton', '取消')}
            </Button>
          </div>
        </div>
      )}

      <div className="space-y-2">
        {!selectedProjectId ? null : loading ? (
          <p className="text-sm text-muted-foreground">{t('agents.workers.loading', '加载中…')}</p>
        ) : agents.length === 0 ? (
          <p className="text-sm italic text-muted-foreground">{t('agents.workers.empty', '该项目还没有员工代理')}</p>
        ) : (
          agents.map((agent) => (
            <div key={agent.id} className="flex items-center justify-between rounded-lg border p-3">
              <div className="flex-1">
                <div className="font-medium">{agent.name}</div>
                <div className="text-xs text-muted-foreground">{agent.description}</div>
                {agent.model && <div className="text-xs text-muted-foreground">model: {agent.model}</div>}
                {agent.tools && <div className="text-xs text-muted-foreground">tools: {agent.tools.join(', ')}</div>}
                <div className="mt-1 text-xs text-muted-foreground">
                  {agent.provider_session_id
                    ? t('agents.workers.trained', '已训练(有派工记忆)')
                    : t('agents.workers.untrained', '未派工')}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void deleteAgent(agent.id)}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
