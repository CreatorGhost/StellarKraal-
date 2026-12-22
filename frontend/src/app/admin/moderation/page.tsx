'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useDispatch } from 'react-redux';
import { setCurrentPage } from '@/store/adminSlice';
import { AppDispatch } from '@/store/store';
import AdminLayout from '@/components/AdminLayout';
import Card from '@/components/Card';
import EmptyState from '@/components/EmptyState';
import ErrorState from '@/components/ErrorState';
import Skeleton from '@/components/Skeleton';
import {
  AdminTable,
  AdminTableRow,
  AdminTableCell,
} from '@/components/AdminTable';

/**
 * Admin moderation page — #802
 * Tables use zebra striping + hover highlight via AdminTable / AdminTableRow.
 */

const FLAGGED_COLUMNS = ['Item', 'Type', 'Flagged By', 'Reported At', 'Actions'];
const QUEUE_COLUMNS = ['Request', 'Submitted By', 'Submitted At', 'Priority'];
const RECENT_ACTIONS_COLUMNS = ['Action', 'Target', 'Moderator', 'Timestamp'];

interface FlaggedItem {
  id: string;
  item: string;
  type: string;
  flaggedBy: string;
  reportedAt: string;
}

interface QueueItem {
  id: string;
  request: string;
  submittedBy: string;
  submittedAt: string;
  priority: string;
}

interface RecentAction {
  id: string;
  action: string;
  target: string;
  moderator: string;
  timestamp: string;
}

const DEMO_FLAGGED: FlaggedItem[] = [];
const DEMO_QUEUE: QueueItem[] = [];
const DEMO_RECENT_ACTIONS: RecentAction[] = [];

function SkeletonRows({ colSpan, rows = 3 }: { colSpan: number; rows?: number }) {
  return (
    <>
      {Array.from({ length: rows }).map((_, i) => (
        <tr key={i}>
          <td colSpan={colSpan} className="px-4 py-3">
            <Skeleton variant="text" />
          </td>
        </tr>
      ))}
    </>
  );
}

export default function ModerationPage() {
  const dispatch = useDispatch<AppDispatch>();
  const pageData = useMemo(
    () => ({
      pageName: 'Moderation',
      routePath: 'moderation',
    }),
    []
  );

  useEffect(() => {
    dispatch(setCurrentPage(pageData));
  }, [dispatch, pageData]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadModeration = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      // In production: fetch flagged content, queue and recent actions.
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load moderation data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadModeration();
  }, [loadModeration]);

  if (error) {
    return (
      <AdminLayout>
        <ErrorState message={error} onRetry={loadModeration} />
      </AdminLayout>
    );
  }

  return (
    <AdminLayout>
      <div className="space-y-6">
        <Card
          header={
            <h2 className="text-xl font-semibold text-brown dark:text-cream">Flagged Content</h2>
          }
        >
          <AdminTable columns={FLAGGED_COLUMNS} caption="Flagged content table">
            {loading ? (
              <SkeletonRows colSpan={FLAGGED_COLUMNS.length} />
            ) : DEMO_FLAGGED.length === 0 ? (
              <tr>
                <td colSpan={FLAGGED_COLUMNS.length} className="px-4 py-6">
                  <EmptyState
                    icon="🚩"
                    title="No flagged content"
                    description="Nothing has been flagged for moderation. New reports will appear here."
                  />
                </td>
              </tr>
            ) : (
              DEMO_FLAGGED.map((item, index) => (
                <AdminTableRow key={item.id} index={index}>
                  <AdminTableCell>{item.item}</AdminTableCell>
                  <AdminTableCell>{item.type}</AdminTableCell>
                  <AdminTableCell className="font-mono text-xs">{item.flaggedBy}</AdminTableCell>
                  <AdminTableCell>{item.reportedAt}</AdminTableCell>
                  <AdminTableCell>
                    <button className="text-sm text-gold-600 hover:underline">Review</button>
                  </AdminTableCell>
                </AdminTableRow>
              ))
            )}
          </AdminTable>
        </Card>

        <Card
          header={
            <h2 className="text-xl font-semibold text-brown dark:text-cream">Moderation Queue</h2>
          }
        >
          <AdminTable columns={QUEUE_COLUMNS} caption="Moderation queue table">
            {loading ? (
              <SkeletonRows colSpan={QUEUE_COLUMNS.length} />
            ) : DEMO_QUEUE.length === 0 ? (
              <tr>
                <td colSpan={QUEUE_COLUMNS.length} className="px-4 py-6">
                  <EmptyState
                    icon="📋"
                    title="Moderation queue is empty"
                    description="There are no pending requests awaiting review right now."
                  />
                </td>
              </tr>
            ) : (
              DEMO_QUEUE.map((item, index) => (
                <AdminTableRow key={item.id} index={index}>
                  <AdminTableCell>{item.request}</AdminTableCell>
                  <AdminTableCell className="font-mono text-xs">{item.submittedBy}</AdminTableCell>
                  <AdminTableCell>{item.submittedAt}</AdminTableCell>
                  <AdminTableCell>{item.priority}</AdminTableCell>
                </AdminTableRow>
              ))
            )}
          </AdminTable>
        </Card>

        <Card
          header={
            <h2 className="text-xl font-semibold text-brown dark:text-cream">Recent Actions</h2>
          }
        >
          <AdminTable columns={RECENT_ACTIONS_COLUMNS} caption="Recent moderation actions table">
            {loading ? (
              <SkeletonRows colSpan={RECENT_ACTIONS_COLUMNS.length} />
            ) : DEMO_RECENT_ACTIONS.length === 0 ? (
              <tr>
                <td colSpan={RECENT_ACTIONS_COLUMNS.length} className="px-4 py-6">
                  <EmptyState
                    icon="🕘"
                    title="No recent moderation actions"
                    description="Moderator actions will be listed here once they are taken."
                  />
                </td>
              </tr>
            ) : (
              DEMO_RECENT_ACTIONS.map((action, index) => (
                <AdminTableRow key={action.id} index={index}>
                  <AdminTableCell>{action.action}</AdminTableCell>
                  <AdminTableCell className="font-mono text-xs">{action.target}</AdminTableCell>
                  <AdminTableCell className="font-mono text-xs">{action.moderator}</AdminTableCell>
                  <AdminTableCell>{action.timestamp}</AdminTableCell>
                </AdminTableRow>
              ))
            )}
          </AdminTable>
        </Card>
      </div>
    </AdminLayout>
  );
}
