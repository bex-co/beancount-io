import { createPlaidWebhookProcessorJob } from "../plaid-webhook-processor-job";
import type { AppLayers } from "@/foundation/composition";
import type { AppConfig } from "@/config/config";
import type { PlaidWebhookEvent } from "@/features/plaid/data/plaid-webhook-event-model/types";

// Mock logger
jest.mock("@/shared/logger", () => {
  const mockLogger = {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    child: jest.fn(),
  };
  mockLogger.child.mockReturnValue(mockLogger);
  return { logger: mockLogger };
});

const mockGetPendingEvents = jest.fn();
const mockMarkAsProcessing = jest.fn();
const mockMarkAsCompleted = jest.fn();
const mockMarkAsFailed = jest.fn();

jest.mock("@/features/plaid/data/plaid-webhook-event-model", () => ({
  PlaidWebhookEventPostgresModel: jest.fn().mockImplementation(() => ({
    getPendingEvents: mockGetPendingEvents,
    markAsProcessing: mockMarkAsProcessing,
    markAsCompleted: mockMarkAsCompleted,
    markAsFailed: mockMarkAsFailed,
  })),
}));

const mockHandleEvent = jest.fn();
jest.mock("@/features/plaid/service/plaid-webhook-service", () => ({
  PlaidWebhookService: jest.fn().mockImplementation(() => ({
    handleEvent: mockHandleEvent,
  })),
}));

function buildEvent(
  overrides: Partial<PlaidWebhookEvent> = {},
): PlaidWebhookEvent {
  return {
    id: "pwe_test1",
    webhookType: "TRANSACTIONS",
    webhookCode: "SYNC_UPDATES_AVAILABLE",
    itemId: "item_abc",
    status: "pending",
    attempts: 0,
    maxAttempts: 5,
    rawBody: "{}",
    receivedAt: new Date(),
    processedAt: null,
    nextRetryAt: null,
    errorMessage: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as PlaidWebhookEvent;
}

function createMockLayers(): AppLayers {
  return {
    database: { db: {} as any, models: {} as any },
    clients: { plaidClient: {} as any, favaClientFactory: {} as any },
    services: {},
    workflows: {},
  } as unknown as AppLayers;
}

describe("createPlaidWebhookProcessorJob", () => {
  let mockLayers: AppLayers;
  let mockConfig: AppConfig;

  beforeEach(() => {
    jest.clearAllMocks();
    mockLayers = createMockLayers();
    mockConfig = { env: "development" } as AppConfig;

    mockMarkAsProcessing.mockResolvedValue(undefined);
    mockMarkAsCompleted.mockResolvedValue(undefined);
    mockMarkAsFailed.mockResolvedValue(undefined);
    mockHandleEvent.mockResolvedValue(undefined);
  });

  it("should create a job with the correct schedule (every 2 minutes)", () => {
    const job = createPlaidWebhookProcessorJob(mockLayers, mockConfig);
    expect(job.schedule).toBe("*/2 * * * *");
    expect(job.task).toBeInstanceOf(Function);
  });

  it("should do nothing when there are no pending events", async () => {
    mockGetPendingEvents.mockResolvedValue([]);

    const job = createPlaidWebhookProcessorJob(mockLayers, mockConfig);
    await job.task();

    expect(mockMarkAsProcessing).not.toHaveBeenCalled();
    expect(mockHandleEvent).not.toHaveBeenCalled();
  });

  it("should process a single pending event successfully", async () => {
    const event = buildEvent();
    mockGetPendingEvents.mockResolvedValue([event]);

    const job = createPlaidWebhookProcessorJob(mockLayers, mockConfig);
    await job.task();

    expect(mockMarkAsProcessing).toHaveBeenCalledWith(
      mockLayers.database.db,
      event.id,
    );
    expect(mockHandleEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        webhook_type: event.webhookType,
        webhook_code: event.webhookCode,
        item_id: event.itemId,
        rawBody: event.rawBody,
      }),
    );
    expect(mockMarkAsCompleted).toHaveBeenCalledWith(
      mockLayers.database.db,
      event.id,
    );
    expect(mockMarkAsFailed).not.toHaveBeenCalled();
  });

  it("should mark an event as failed when handleEvent throws", async () => {
    const event = buildEvent({ id: "pwe_fail1" });
    mockGetPendingEvents.mockResolvedValue([event]);
    mockHandleEvent.mockRejectedValue(new Error("Processing error"));

    const job = createPlaidWebhookProcessorJob(mockLayers, mockConfig);
    await job.task(); // Should NOT throw

    expect(mockMarkAsFailed).toHaveBeenCalledWith(
      mockLayers.database.db,
      event.id,
      expect.any(Error),
    );
    expect(mockMarkAsCompleted).not.toHaveBeenCalled();
  });

  it("should continue processing subsequent events after one fails", async () => {
    const event1 = buildEvent({ id: "pwe_1" });
    const event2 = buildEvent({ id: "pwe_2" });
    mockGetPendingEvents.mockResolvedValue([event1, event2]);

    // First event fails, second succeeds
    mockHandleEvent
      .mockRejectedValueOnce(new Error("First event error"))
      .mockResolvedValueOnce(undefined);

    const job = createPlaidWebhookProcessorJob(mockLayers, mockConfig);
    await job.task();

    // Both events should be attempted
    expect(mockMarkAsProcessing).toHaveBeenCalledTimes(2);
    expect(mockHandleEvent).toHaveBeenCalledTimes(2);

    // First failed, second completed
    expect(mockMarkAsFailed).toHaveBeenCalledWith(
      mockLayers.database.db,
      event1.id,
      expect.any(Error),
    );
    expect(mockMarkAsCompleted).toHaveBeenCalledWith(
      mockLayers.database.db,
      event2.id,
    );
  });

  it("should process multiple events successfully", async () => {
    const events = [
      buildEvent({ id: "pwe_a" }),
      buildEvent({ id: "pwe_b" }),
      buildEvent({ id: "pwe_c" }),
    ];
    mockGetPendingEvents.mockResolvedValue(events);

    const job = createPlaidWebhookProcessorJob(mockLayers, mockConfig);
    await job.task();

    expect(mockMarkAsProcessing).toHaveBeenCalledTimes(3);
    expect(mockHandleEvent).toHaveBeenCalledTimes(3);
    expect(mockMarkAsCompleted).toHaveBeenCalledTimes(3);
    expect(mockMarkAsFailed).not.toHaveBeenCalled();
  });

  it("should request up to 50 pending events per run", async () => {
    mockGetPendingEvents.mockResolvedValue([]);

    const job = createPlaidWebhookProcessorJob(mockLayers, mockConfig);
    await job.task();

    expect(mockGetPendingEvents).toHaveBeenCalledWith(
      mockLayers.database.db,
      50,
    );
  });

  it("should log info-level summary when there are failures", async () => {
    const event = buildEvent({ id: "pwe_fail" });
    mockGetPendingEvents.mockResolvedValue([event]);
    mockHandleEvent.mockRejectedValue(new Error("fail"));
    const { logger } = jest.requireMock("@/shared/logger") as {
      logger: { info: jest.Mock };
    };

    const job = createPlaidWebhookProcessorJob(mockLayers, mockConfig);
    await job.task();

    expect(logger.info).toHaveBeenCalledWith(
      "Webhook processing batch completed with failures",
      expect.objectContaining({ failureCount: 1 }),
    );
  });

  it("leaves an event alone that another processor took first", async () => {
    const events = [buildEvent({ id: "pwe_taken" }), buildEvent()];
    mockGetPendingEvents.mockResolvedValue(events);
    mockMarkAsProcessing.mockResolvedValueOnce(false);

    await createPlaidWebhookProcessorJob(mockLayers, mockConfig).task();

    expect(mockHandleEvent).toHaveBeenCalledTimes(1);
    expect(mockMarkAsCompleted.mock.calls).toEqual([
      [mockLayers.database.db, "pwe_test1"],
    ]);
    expect(mockMarkAsFailed).not.toHaveBeenCalled();
  });

  it("stops waiting for an event that hangs before the next run, and processes the others meanwhile", async () => {
    jest.useFakeTimers();
    try {
      const others = Array.from({ length: 12 }, (_, i) =>
        buildEvent({ id: `pwe_${i}` }),
      );
      mockGetPendingEvents.mockResolvedValue([
        buildEvent({ id: "pwe_hangs" }),
        ...others,
      ]);
      let failLate!: (error: Error) => void;
      mockHandleEvent.mockReturnValueOnce(
        new Promise((_, reject) => {
          failLate = reject;
        }),
      );

      const run = createPlaidWebhookProcessorJob(mockLayers, mockConfig).task();
      await jest.advanceTimersByTimeAsync(0);
      expect(mockMarkAsCompleted).toHaveBeenCalledTimes(others.length);
      expect(mockMarkAsFailed).not.toHaveBeenCalled();

      await jest.advanceTimersByTimeAsync(119 * 1000);
      await run;
      expect(mockMarkAsFailed.mock.calls).toEqual([
        [mockLayers.database.db, "pwe_hangs", expect.any(Error)],
      ]);
      // Nobody waits for it any more: its own failure must not be unhandled.
      failLate(new Error("socket hang up"));
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  it("goes on with the other events when one's state cannot be saved", async () => {
    const events = [
      buildEvent({ id: "pwe_unsaved" }),
      ...Array.from({ length: 12 }, (_, i) => buildEvent({ id: `pwe_${i}` })),
    ];
    mockGetPendingEvents.mockResolvedValue(events);
    mockHandleEvent.mockRejectedValueOnce(new Error("sync failed"));
    mockMarkAsFailed.mockRejectedValueOnce(new Error("connection terminated"));

    await createPlaidWebhookProcessorJob(mockLayers, mockConfig).task();

    expect(mockMarkAsCompleted).toHaveBeenCalledTimes(12);
  });
});
