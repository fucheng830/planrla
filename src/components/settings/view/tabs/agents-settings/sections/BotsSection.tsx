import { Bot, Check, Plus, Trash2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Button, Input } from '../../../../../../shared/view/ui';
import { useBotsSettings } from '../../../../hooks/useBotsSettings';

export default function BotsSection() {
  const { t } = useTranslation('settings');
  const {
    bots, loading, showNewForm, setShowNewForm,
    newName, setNewName, newDescription, setNewDescription, newSoul, setNewSoul,
    createBot, deleteBot,
    selectedBotId, setSelectedBotId, pendingMemory, approveMemory, rejectMemory,
  } = useBotsSettings({ confirmDeleteText: t('bots.confirmDelete') });

  return (
    <div className="space-y-4">
      {/* item65: Bot 管理入口已迁至左侧边栏 Bots 区;本页降级为文件级编辑入口。 */}
      <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
        {t('bots.movedToSidebar', { defaultValue: 'Bot management has moved to the sidebar Bots section. This page keeps file-level editing only.' })}
      </div>
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-sm font-semibold">{t('bots.title')}</h3>
          <p className="text-xs text-muted-foreground">{t('bots.description')}</p>
        </div>
        <Button size="sm" variant="outline" onClick={() => setShowNewForm(!showNewForm)}>
          <Plus className="mr-1 h-3.5 w-3.5" />
          {t('bots.addButton')}
        </Button>
      </div>

      {showNewForm && (
        <div className="space-y-2 rounded-lg border border-border p-3">
          <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder={t('bots.form.namePlaceholder')} />
          <Input value={newDescription} onChange={(e) => setNewDescription(e.target.value)} placeholder={t('bots.form.descriptionPlaceholder')} />
          <textarea
            value={newSoul}
            onChange={(e) => setNewSoul(e.target.value)}
            placeholder={t('bots.form.soulPlaceholder')}
            className="min-h-[80px] w-full rounded-md border border-border bg-transparent p-2 text-sm"
          />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setShowNewForm(false)}>{t('bots.form.cancelButton')}</Button>
            <Button size="sm" onClick={() => void createBot()} disabled={!newName.trim()}>{t('bots.form.addButton')}</Button>
          </div>
        </div>
      )}

      {loading && <p className="text-xs text-muted-foreground">…</p>}
      {!loading && bots.length === 0 && <p className="text-xs text-muted-foreground">{t('bots.empty')}</p>}

      <div className="space-y-2">
        {bots.map((bot) => (
          <div key={bot.id} className="rounded-lg border border-border p-3">
            <div className="flex items-center gap-2">
              <Bot className="h-4 w-4 flex-shrink-0 text-primary" />
              <span className="flex-1 truncate text-sm font-medium">{bot.name}</span>
              <Button size="sm" variant="ghost" onClick={() => setSelectedBotId(selectedBotId === bot.id ? null : bot.id)}>
                {t('bots.memoryAudit')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => void deleteBot(bot.id)} title={t('bots.confirmDelete')}>
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
            {bot.description && <p className="mt-1 text-xs text-muted-foreground">{bot.description}</p>}

            {selectedBotId === bot.id && (
              <div className="mt-3 space-y-2 border-t border-border pt-3">
                <p className="text-xs font-medium">{t('bots.memoryPending')}</p>
                {pendingMemory.length === 0 && <p className="text-xs text-muted-foreground">{t('bots.memoryEmpty')}</p>}
                {pendingMemory.map((item) => (
                  <div key={item.id} className="flex items-start gap-2 rounded border border-border/60 p-2">
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-xs">{item.content}</p>
                      {item.rationale && <p className="mt-0.5 text-[11px] text-muted-foreground">{item.rationale}</p>}
                    </div>
                    <Button size="sm" variant="ghost" onClick={() => void approveMemory(bot.id, item.id)} title={t('bots.approve')}>
                      <Check className="h-3.5 w-3.5 text-green-600" />
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => void rejectMemory(bot.id, item.id)} title={t('bots.reject')}>
                      <X className="h-3.5 w-3.5 text-red-600" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
