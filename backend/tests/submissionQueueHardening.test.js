import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
const { SubmissionQueue } = require('../services/submissionQueue');

describe('Hardened Submission Queue Verification', () => {
  let queue;

  beforeEach(() => {
    queue = new SubmissionQueue({
      batchSize: 50, // Higher than maxQueueSize so enqueue won't auto-flush prematurely
      flushIntervalMs: 5000,
      maxRetries: 2,
      maxQueueSize: 10,
      retryBackoffMs: 10
    });
    queue.stop();
  });

  afterEach(() => {
    queue.stop();
  });

  it('Backpressure Guard: Rejects or diverts when maxQueueSize is exceeded', async () => {
    let deadletterCalls = [];
    queue.persistToDeadLetter = async function(items, reason) {
      deadletterCalls.push({ items, reason });
    };

    // Fill queue to capacity (10)
    for (let i = 1; i <= 10; i++) {
      const enqueued = queue.enqueue({ id: i, dept_id: 'CSE' });
      expect(enqueued).toBe(true);
    }
    expect(queue.getQueueLength()).toBe(10);

    // 11th item exceeds capacity
    const overflowEnqueued = queue.enqueue({ id: 11, dept_id: 'CSE' });
    expect(overflowEnqueued).toBe(false);
    expect(queue.getQueueLength()).toBe(10); // Queue strictly capped at 10
    expect(deadletterCalls.length).toBe(1);
    expect(deadletterCalls[0].reason).toContain('Backpressure');
  });

  it('Dead-Letter Persistence: Dispatches failed items to persistToDeadLetter on retry exhaustion', async () => {
    let savedDeadLetters = [];
    queue.persistToDeadLetter = async function(items, reason) {
      savedDeadLetters.push(...items);
    };

    // Mock createTransaction to return mock transaction
    queue.createTransaction = async function() {
      return {
        commit: async () => {},
        rollback: async () => {}
      };
    };

    // Mock persistBatchToDatabase to trigger batch failure and retry exhaustion
    queue.persistBatchToDatabase = async function() {
      throw new Error('Database locked / write failed');
    };

    // Item already reached maxRetries
    queue.queue.push({ id: 'EXHAUSTED_ITEM', _retryCount: 2, dept_id: 'CSE' });

    await queue.flush();

    expect(savedDeadLetters.length).toBe(1);
    expect(savedDeadLetters[0].id).toBe('EXHAUSTED_ITEM');
    expect(queue.getStatus().totalDeadLettered).toBe(1);
    expect(queue.getQueueLength()).toBe(0);
  });

  it('Poison-Pill Batch Isolation: Decomposes batch so healthy items commit even if one fails', async () => {
    let singleFlushed = [];

    // Mock transaction with mock rollback and commit
    queue.createTransaction = async function() {
      return {
        commit: async () => {},
        rollback: async () => {}
      };
    };

    // Mock persistBatchToDatabase: fails when batch has > 1 item, or if item is #2
    queue.persistBatchToDatabase = async function(batchItems) {
      if (batchItems.length > 1) {
        // Bulk attempt fails because of poison pill #2
        throw new Error('Batch constraint violation (Poison Pill #2)');
      } else {
        const item = batchItems[0];
        if (item.id === 2) {
          throw new Error('Specific foreign key violation for #2');
        }
        singleFlushed.push(item.id);
      }
    };

    queue.persistToDeadLetter = async function() {};

    // Enqueue 3 items where #2 is corrupted
    queue.queue.push(
      { id: 1, dept_id: 'CSE' },
      { id: 2, dept_id: 'CSE' },
      { id: 3, dept_id: 'CSE' }
    );

    await queue.flush();

    // Items 1 and 3 should have succeeded during sub-batch decomposition!
    expect(singleFlushed).toContain(1);
    expect(singleFlushed).toContain(3);
    expect(singleFlushed).not.toContain(2);

    // Item 2 should have been isolated and re-inserted for retry
    expect(queue.getQueueLength()).toBe(1);
    expect(queue.queue[0].id).toBe(2);
    expect(queue.queue[0]._retryCount).toBe(1);
  });
});
