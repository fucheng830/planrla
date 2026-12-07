import { useCallback, useEffect, useState } from 'react';

import { authenticatedFetch } from '../../../utils/api';

export type BotItem = {
  id: string;
  name: string;
  description: string | null;
  defaultProvider: string | null;
  defaultModel: string | null;
};

export type MemoryAuditItem = {
  id: number;
  bot_id: string;
  content: string;
  rationale: string | null;
  status: 'proposed' | 'approved' | 'rejected';
  created_at: string;
};

export type UseBotsSettingsArgs = {
  confirmDeleteText: string;
};

export function useBotsSettings({ confirmDeleteText }: UseBotsSettingsArgs) {
  const [bots, setBots] = useState<BotItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [showNewForm, setShowNewForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newSoul, setNewSoul] = useState('');
  // 审批面板:当前选中 bot 的 pending 提议
  const [selectedBotId, setSelectedBotId] = useState<string | null>(null);
  const [pendingMemory, setPendingMemory] = useState<MemoryAuditItem[]>([]);

  const fetchBots = useCallback(async () => {
    try {
      setLoading(true);
      const response = await authenticatedFetch('/api/bots');
      const payload = await response.json() as { data?: { bots?: BotItem[] } };
      setBots(Array.isArray(payload.data?.bots) ? payload.data.bots : []);
    } catch (error) {
      console.error('Error fetching bots:', error);
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchPendingMemory = useCallback(async (botId: string) => {
    try {
      const response = await authenticatedFetch(`/api/bots/${encodeURIComponent(botId)}/memory-audit?status=pending`);
      const payload = await response.json() as { data?: { requests?: MemoryAuditItem[] } };
      setPendingMemory(Array.isArray(payload.data?.requests) ? payload.data.requests : []);
    } catch (error) {
      console.error('Error fetching memory audit:', error);
    }
  }, []);

  useEffect(() => { void fetchBots(); }, [fetchBots]);

  useEffect(() => {
    if (selectedBotId) void fetchPendingMemory(selectedBotId);
    else setPendingMemory([]);
  }, [selectedBotId, fetchPendingMemory]);

  const createBot = useCallback(async () => {
    if (!newName.trim()) return;
    try {
      await authenticatedFetch('/api/bots', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newName, description: newDescription, soul: newSoul || null }),
      });
      setNewName(''); setNewDescription(''); setNewSoul('');
      setShowNewForm(false);
      await fetchBots();
    } catch (error) {
      console.error('Error creating bot:', error);
    }
  }, [newName, newDescription, newSoul, fetchBots]);

  const deleteBot = useCallback(async (botId: string) => {
    if (!window.confirm(confirmDeleteText)) return;
    try {
      await authenticatedFetch(`/api/bots/${encodeURIComponent(botId)}`, { method: 'DELETE' });
      if (selectedBotId === botId) setSelectedBotId(null);
      await fetchBots();
    } catch (error) {
      console.error('Error deleting bot:', error);
    }
  }, [confirmDeleteText, selectedBotId, fetchBots]);

  const approveMemory = useCallback(async (botId: string, auditId: number) => {
    try {
      await authenticatedFetch(`/api/bots/${encodeURIComponent(botId)}/memory-approve/${auditId}`, { method: 'POST' });
      await fetchPendingMemory(botId);
    } catch (error) {
      console.error('Error approving memory:', error);
    }
  }, [fetchPendingMemory]);

  const rejectMemory = useCallback(async (botId: string, auditId: number) => {
    try {
      await authenticatedFetch(`/api/bots/${encodeURIComponent(botId)}/memory-reject/${auditId}`, { method: 'POST' });
      await fetchPendingMemory(botId);
    } catch (error) {
      console.error('Error rejecting memory:', error);
    }
  }, [fetchPendingMemory]);

  return {
    bots, loading, showNewForm, setShowNewForm,
    newName, setNewName, newDescription, setNewDescription, newSoul, setNewSoul,
    createBot, deleteBot,
    selectedBotId, setSelectedBotId, pendingMemory, approveMemory, rejectMemory,
    refresh: fetchBots,
  };
}
