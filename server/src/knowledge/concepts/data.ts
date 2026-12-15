/**
 * Curated concept cards: data engineering (BRD FR-10, FR-11, Scenario C).
 *
 * General knowledge only (source: 'curated'). Project-specific roles are produced separately as
 * ConceptInstances with evidence; nothing here claims anything about an analyzed repository.
 * Honesty rule reflected in the text: configured behaviour (e.g. a checkpoint location in config),
 * inferred behaviour and runtime-observed behaviour are different things and must not be conflated.
 * Depth text is markdown; formulas use plain Unicode notation (no LaTeX) so any renderer shows them.
 * Owner: knowledge-ai agent.
 */
import type { Concept } from '@codeatlas/shared';

/** Dedent a markdown template literal and turn `~~~` fence markers into triple-backtick fences. */
function md(strings: TemplateStringsArray, ...values: unknown[]): string {
  let text = strings[0];
  values.forEach((v, i) => {
    text += String(v) + strings[i + 1];
  });
  const lines = text.replace(/^\s*\n/, '').split('\n');
  const indents = lines.filter((l) => l.trim() !== '').map((l) => /^ */.exec(l)![0].length);
  const cut = indents.length > 0 ? Math.min(...indents) : 0;
  return lines
    .map((l) => l.slice(cut))
    .join('\n')
    .replace(/~~~/g, '```')
    .trim();
}

/** Every card in this file is curated general knowledge. */
function card(c: Omit<Concept, 'source'>): Concept {
  return { ...c, source: 'curated' };
}

export const dataConcepts: Concept[] = [
  // ---------------------------------------------------------------------------
  card({
    id: 'concept:etl-pipelines',
    name: 'ETL / ELT pipelines',
    aliases: ['ETL', 'ELT', 'extract transform load', 'data pipeline', 'ingestion pipeline', 'dbt models'],
    category: 'data',
    summary:
      "Pipelines that Extract data from sources, Transform it (clean, join, aggregate) and Load it into a destination; in ELT, raw data is loaded first and transformed inside the warehouse.",
    depths: {
      0: md`
        Making juice: you gather fruit from the market (extract), wash, peel and blend it
        (transform), then pour it into bottles for the fridge (load). A data pipeline does the same
        with data: collect it, tidy it up, and store it where people and programs can use it.
      `,
      1: md`
        Typical roles: nightly reporting tables, syncing an application database into a warehouse,
        and document ingestion for retrieval systems (parse → chunk → embed → index).

        How to recognise it in code:
        - functions or tasks named \`extract_*\`, \`transform_*\`, \`load_*\`, \`ingest\`, \`sync\`
        - \`pd.read_csv\`/\`read_sql\` → transformations → \`to_parquet\`/\`to_sql\`; Spark \`read\` → \`write\`
        - dbt projects (\`models/*.sql\` using \`ref()\` and \`source()\`), \`INSERT ... SELECT\`, \`MERGE\`, \`COPY INTO\`
        - orchestration code (Airflow DAGs, Dagster assets) scheduling these steps
      `,
      2: md`
        Illustrative example (small, idempotent pandas ETL):

        ~~~python
        import pandas as pd

        def extract(path: str) -> pd.DataFrame:
            return pd.read_csv(path, parse_dates=["order_ts"])

        def transform(df: pd.DataFrame) -> pd.DataFrame:
            df = df.dropna(subset=["order_id"]).drop_duplicates(subset=["order_id"])
            df["order_date"] = df["order_ts"].dt.date
            return df.groupby("order_date", as_index=False).agg(revenue=("amount", "sum"),
                                                                orders=("order_id", "count"))

        def load(df: pd.DataFrame, day: str) -> None:
            # Overwrite exactly one partition per run -> re-running the same day is safe (idempotent).
            df.to_parquet(f"warehouse/daily_revenue/date={day}.parquet", index=False)  # needs pyarrow

        load(transform(extract("raw/orders_2024-06-01.csv")), "2024-06-01")
        ~~~
      `,
      3: md`
        Building blocks:
        - **Staging**: land raw data unchanged first, so transforms can be re-run.
        - **Incremental loads**: process only new or changed rows using a high-water-mark column
          (\`updated_at\`) or change data capture (CDC) from the database log.
        - **Idempotent writes**: overwrite a partition, or upsert with \`MERGE\`/\`ON CONFLICT\`, so retries
          and backfills do not duplicate data.
        - **Validation**: schema checks, row counts, null/uniqueness tests (e.g. dbt tests) before publishing.
        - **Backfills**: re-running historical periods after logic changes.
      `,
      4: md`
        A pipeline is function composition, load(transform(extract(source))), arranged as a DAG of
        tasks when steps depend on each other. Most transformations are relational-algebra
        operations: selection σ (filter), projection π (choose columns), join ⋈, and grouped
        aggregation γ.

        An incremental run processes Δ = rows(t₁) \\ rows(t₀) (new or changed rows) instead of the full
        set, which is correct only if the change-detection rule captures every change. A load step L
        is idempotent when L(L(state, batch), batch) = L(state, batch).

        Prerequisites: dataframes, SQL.
      `,
      5: md`
        Expert considerations:
        - **ETL vs ELT**: ELT uses the warehouse's compute and keeps raw data for re-processing; ETL
          can reduce what lands in the warehouse (useful for privacy) but makes re-processing harder.
        - **Full refresh vs incremental**: full refresh is simple and self-healing; incremental is cheaper
          but must handle late-arriving and updated records.
        - **Schema evolution**: upstream column changes silently break or corrupt transforms; use data
          contracts and schema checks.
        - **"Succeeded" ≠ correct**: monitor freshness, volume and distribution of outputs, not only job status.
      `,
    },
    prerequisites: ['concept:dataframes', 'concept:sql'],
    related: [
      'concept:batch-vs-streaming',
      'concept:workflow-orchestration',
      'concept:data-lineage',
      'concept:idempotency-and-deduplication',
      'concept:relational-databases',
    ],
    alternatives: ['concept:batch-vs-streaming'],
    misconceptions: [
      "ETL is a specific product; it is a pattern implemented with scripts, SQL, Spark, dbt and many other tools.",
      "Running a pipeline twice is harmless; without idempotent writes it duplicates or corrupts data.",
      "If the job finished successfully, the data is correct; jobs can succeed while producing empty or wrong outputs.",
    ],
    tradeoffs: [
      "Full refreshes are simple and robust but expensive at scale; incremental loads are efficient but more error-prone.",
      "Transforming before loading (ETL) limits stored data; loading raw first (ELT) keeps flexibility for re-processing.",
      "Strict validation gates catch bad data early but can block downstream consumers on minor issues.",
    ],
    failureModes: [
      "Duplicate rows after a retried or backfilled run that appends instead of overwriting/upserting.",
      "Missed records when an incremental watermark column is not updated by every write path.",
      "Silent schema drift upstream producing nulls or misaligned columns downstream.",
    ],
    references: [
      { title: 'Extract, transform, load (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Extract,_transform,_load', kind: 'reference' },
      { title: 'pandas documentation', url: 'https://pandas.pydata.org/docs/', kind: 'official' },
      { title: 'dbt documentation', url: 'https://docs.getdbt.com/', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:etl-pipelines:1',
        prompt: 'Which code pattern most clearly indicates an ETL step?',
        options: [
          'A React component rendering a table',
          'df = pd.read_csv(src); df = clean(df); df.to_parquet(dst)',
          'A unit test asserting 2 + 2 == 4',
          'An HTTP route returning a health check',
        ],
        answerIndex: 1,
        explanation: 'Reading from a source, transforming, and writing to a destination is the extract–transform–load shape.',
        depth: 1,
      },
      {
        id: 'check:etl-pipelines:2',
        prompt: 'A daily job appends rows to a table. It fails half-way and is retried. What design prevents duplicates?',
        options: [
          'Running it twice as often',
          'Making the load idempotent, e.g. overwriting the day’s partition or upserting by key',
          'Adding more logging',
          'Increasing the retry count',
        ],
        answerIndex: 1,
        explanation: 'Idempotent loads give the same final state no matter how many times the run is repeated.',
        depth: 3,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:batch-vs-streaming',
    name: 'Batch vs stream processing',
    aliases: ['batch processing', 'stream processing', 'streaming', 'micro-batch', 'real-time pipeline', 'Lambda architecture', 'Kappa architecture'],
    category: 'data',
    summary:
      "Batch processing handles bounded datasets in scheduled runs; stream processing handles unbounded flows of events continuously, trading simplicity for lower latency.",
    depths: {
      0: md`
        Doing all the laundry once a week is batch processing: efficient, but your favourite shirt
        might be dirty for days. Washing each dish right after you use it is streaming: things are
        always up to date, but you are always a little busy.
      `,
      1: md`
        Typical roles: batch for nightly reports, model training sets and backfills; streaming for
        fraud detection, live dashboards, alerting and keeping search indexes fresh.

        How to recognise it in code:
        - batch: cron/Airflow schedules, \`spark.read\`, \`pd.read_parquet\`, date-partitioned paths like \`dt=2024-06-01\`
        - streaming: \`spark.readStream\`/\`writeStream\`, Flink \`DataStream\`/\`StreamExecutionEnvironment\`,
          Kafka consumers (\`subscribe\`, \`poll\`), \`trigger(processingTime=...)\`, windows, watermarks,
          \`checkpointLocation\`
      `,
      2: md`
        Illustrative example (Spark: same transformation, batch vs streaming):

        ~~~python
        from pyspark.sql import SparkSession, functions as F
        spark = SparkSession.builder.getOrCreate()

        # Batch: read a bounded dataset once
        daily = spark.read.parquet("s3://lake/events/dt=2024-06-01/")
        daily.groupBy("country").count().write.mode("overwrite").parquet("s3://lake/agg/dt=2024-06-01/")

        # Streaming: read an unbounded topic continuously
        events = (spark.readStream.format("kafka")
                  .option("kafka.bootstrap.servers", "broker:9092")
                  .option("subscribe", "events").load())
        counts = events.groupBy(F.col("key")).count()
        (counts.writeStream.outputMode("complete").format("console")
               .option("checkpointLocation", "/chk/events-counts")   # progress + state for recovery
               .start())
        ~~~
      `,
      3: md`
        **Batch**: read a snapshot, compute, write results; on failure, re-run the batch. Simple to
        reason about and test.

        **Streaming**: a long-running job consumes events continuously (record-at-a-time, as in Flink,
        or micro-batches, as in Spark Structured Streaming). It keeps **state** (counts, joins,
        windows), handles **event time vs processing time**, and periodically **checkpoints** source
        offsets plus state so it can resume after failure.

        Architectures: *Lambda* runs batch and streaming paths side by side; *Kappa* uses only
        streaming and reprocesses history by replaying a retained log.
      `,
      4: md`
        The Dataflow model (Akidau et al., "The Dataflow Model", VLDB 2015) frames both as
        processing of datasets that are either **bounded** or **unbounded**; batch is the special
        case where the input is complete. For unbounded input, results are computed per **window**:

        - tumbling windows: [kT, (k + 1)T)
        - sliding windows of size T every S (S < T)
        - session windows: separated by inactivity gaps

        End-to-end latency ≈ processing time + time waited for input completeness, which is why
        completeness (watermarks) and latency trade off. Prerequisite: ETL pipelines.
      `,
      5: md`
        Expert considerations:
        - **Choose by latency requirement**: if hourly freshness is fine, batch or micro-batch is usually
          cheaper and simpler than true streaming.
        - **Operational cost**: always-on clusters, state stores, checkpoint storage, upgrades without
          losing state.
        - **Correctness**: late and out-of-order data, duplicates, and exactly-once guarantees that hold
          only inside the engine unless sinks are transactional or idempotent.
        - **Reprocessing**: streaming backfills require retained input logs and deterministic logic.
        - **Testing** stateful streaming jobs is harder; keep transformations pure and test them as batch.
      `,
    },
    prerequisites: ['concept:etl-pipelines'],
    related: [
      'concept:message-brokers',
      'concept:event-time-and-watermarks',
      'concept:checkpointing-and-recovery',
      'concept:queues-and-backpressure',
      'concept:workflow-orchestration',
    ],
    alternatives: [],
    misconceptions: [
      "Streaming is always better because it is faster; it costs more to run and is harder to get right.",
      "Streaming frameworks automatically give exactly-once results end to end; sinks and side effects must cooperate.",
      "Batch cannot be near real-time; micro-batches every minute are common and often sufficient.",
    ],
    tradeoffs: [
      "Lower latency (streaming) versus simpler operations, testing and reprocessing (batch).",
      "Larger micro-batch intervals improve throughput and efficiency but increase latency.",
      "Running both batch and streaming paths (Lambda) gives correctness and freshness but duplicates logic.",
    ],
    failureModes: [
      "Unbounded state growth in a streaming job (e.g. aggregations without watermarks) until it runs out of memory.",
      "Lost or duplicated results after restart because checkpoints were not configured or sinks were not idempotent.",
      "Batch jobs reading partially written input because they started before upstream data was complete.",
    ],
    references: [
      { title: 'Apache Kafka documentation', url: 'https://kafka.apache.org/documentation/', kind: 'official' },
      { title: 'Apache Spark documentation', url: 'https://spark.apache.org/docs/latest/', kind: 'official' },
      { title: 'Apache Flink documentation', url: 'https://nightlies.apache.org/flink/flink-docs-stable/', kind: 'official' },
      { title: 'Apache Beam programming guide', url: 'https://beam.apache.org/documentation/programming-guide/', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:batch-vs-streaming:1',
        prompt: 'Which call indicates stream processing rather than batch processing in Spark?',
        options: ['spark.read.parquet(path)', 'spark.readStream.format("kafka")', 'df.toPandas()', 'df.write.mode("overwrite")'],
        answerIndex: 1,
        explanation: 'readStream creates an unbounded streaming DataFrame; read creates a bounded batch DataFrame.',
        depth: 1,
      },
      {
        id: 'check:batch-vs-streaming:2',
        prompt: 'What does a streaming checkpoint typically store so a job can resume after failure?',
        options: [
          'Only the job’s source code',
          'Source offsets (how far it has read) and operator state (e.g. running aggregates)',
          'A copy of every output row',
          'The cluster’s CPU usage',
        ],
        answerIndex: 1,
        explanation: 'Restoring offsets and state together lets the job continue consistently from the last checkpoint.',
        depth: 3,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:message-brokers',
    name: 'Message brokers',
    aliases: ['Kafka', 'RabbitMQ', 'SQS', 'pub/sub', 'event bus', 'topics', 'consumer groups', 'message queue'],
    category: 'data',
    summary:
      "Middleware (such as Kafka, RabbitMQ, Amazon SQS or Redis Streams) that accepts messages from producers, stores them durably and delivers them to consumers, decoupling services in time and load.",
    depths: {
      0: md`
        A post office: senders drop off letters whenever they like, the post office keeps them
        safe, and recipients collect them when they are ready. Neither side needs the other to be
        available at the same moment.
      `,
      1: md`
        Typical roles: asynchronous processing (uploads, emails), event-driven communication between
        services, ingestion pipelines feeding streaming jobs, and buffering traffic spikes.

        How to recognise it in code:
        - Kafka: \`KafkaProducer.send\`, \`producer.flush\`, \`KafkaConsumer\`/\`subscribe\`, \`group_id\`, topics,
          \`kafkajs\`, \`confluent_kafka\`
        - RabbitMQ: \`basic_publish\`, \`queue_declare\`, \`basic_ack\`, \`amqplib\`, exchanges and routing keys
        - SQS: \`send_message\`, \`receive_message\`, \`delete_message\`, visibility timeout, dead-letter queue
        - Celery/RQ/BullMQ with a broker URL (Redis/RabbitMQ)
      `,
      2: md`
        Illustrative example (kafka-python, at-least-once consumption):

        ~~~python
        import json
        from kafka import KafkaProducer, KafkaConsumer

        producer = KafkaProducer(bootstrap_servers="broker:9092",
                                 value_serializer=lambda v: json.dumps(v).encode())
        producer.send("orders", key=b"customer-42", value={"order_id": "o-1", "amount": 30})
        producer.flush()

        consumer = KafkaConsumer("orders", bootstrap_servers="broker:9092",
                                 group_id="billing", enable_auto_commit=False)
        for msg in consumer:
            handle(json.loads(msg.value))   # must be idempotent: redelivery is possible
            consumer.commit()               # commit AFTER processing -> at-least-once
        ~~~
      `,
      3: md`
        Two broad designs:
        - **Log-based** (Kafka, Redis Streams): topics are partitioned append-only logs; messages are
          retained for a period and consumers track their **offset**. A **consumer group** splits
          partitions among its members. Ordering is guaranteed **only within a partition**.
        - **Queue-based** (RabbitMQ, SQS): messages are delivered to a consumer and removed after
          acknowledgement; unacknowledged messages reappear (e.g. after a visibility timeout), and
          repeatedly failing ones go to a **dead-letter queue**.

        Delivery semantics depend on when progress is recorded: commit before processing gives
        **at-most-once**; commit after gives **at-least-once** (duplicates possible). "Effectively
        once" requires idempotent processing or transactional writes.
      `,
      4: md`
        Keyed messages are routed with partition = hash(key) mod N, so all messages with the same key
        land in the same partition and stay ordered relative to each other. Within a consumer group,
        useful parallelism ≤ N partitions. **Consumer lag** = log-end offset − committed offset,
        per partition; sustained growing lag means consumers are slower than producers.

        Prerequisite: queues and backpressure. Related: event-driven architecture.
      `,
      5: md`
        Expert considerations:
        - **Ordering vs parallelism**: more partitions increase throughput but only per-key ordering survives;
          changing the partition count changes the key → partition mapping.
        - **Poison messages** need dead-letter handling, or one bad message stalls a partition.
        - **Rebalances** (consumers joining/leaving) cause redelivery; consumers must be idempotent.
        - **Schema evolution**: use versioned schemas (e.g. a schema registry) so producers and consumers
          can change independently.
        - **Operational weight**: brokers are critical infrastructure; a direct HTTP call may be simpler
          when you need an immediate response and have low volume.
      `,
    },
    prerequisites: ['concept:queues-and-backpressure'],
    related: [
      'concept:event-driven-architecture',
      'concept:batch-vs-streaming',
      'concept:idempotency-and-deduplication',
      'concept:event-time-and-watermarks',
      'concept:retries-and-backoff',
    ],
    alternatives: ['concept:rest-api'],
    misconceptions: [
      "Kafka guarantees global ordering across a topic; ordering holds only within a partition.",
      "Exactly-once delivery happens automatically; most setups are at-least-once and require idempotent consumers.",
      "Using a broker removes the need for error handling; failed messages still need retries, dead-letter queues and alerts.",
    ],
    tradeoffs: [
      "Decoupling and buffering versus extra infrastructure, eventual consistency and harder debugging.",
      "More partitions or queues raise throughput but weaken ordering guarantees and add coordination overhead.",
      "Long retention enables replay and reprocessing but costs storage and may retain sensitive data.",
    ],
    failureModes: [
      "Duplicate processing after consumer crashes or rebalances when handlers are not idempotent.",
      "A poison message blocking a partition or queue because there is no dead-letter path.",
      "Message loss from committing offsets before processing (at-most-once) without realising it.",
      "Growing consumer lag unnoticed until data is hours stale or retention deletes unread messages.",
    ],
    references: [
      { title: 'Apache Kafka documentation', url: 'https://kafka.apache.org/documentation/', kind: 'official' },
      { title: 'RabbitMQ', url: 'https://www.rabbitmq.com/', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:message-brokers:1',
        prompt: 'In Kafka, which ordering guarantee holds?',
        options: [
          'All messages in a topic are delivered in global order',
          'Messages are ordered within a single partition',
          'No ordering at all',
          'Messages are ordered by their size',
        ],
        answerIndex: 1,
        explanation: 'Each partition is an ordered log; there is no total order across partitions.',
        depth: 3,
      },
      {
        id: 'check:message-brokers:2',
        prompt: 'A consumer commits its offset only after successfully processing each message. Which delivery semantics does this give?',
        options: ['At-most-once', 'At-least-once', 'Exactly-once end to end', 'No guarantee'],
        answerIndex: 1,
        explanation: 'If it crashes after processing but before committing, the message is redelivered — possibly processed twice, never lost.',
        depth: 2,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:event-time-and-watermarks',
    name: 'Event time and watermarks',
    aliases: ['event time', 'processing time', 'watermark', 'late data', 'allowed lateness', 'out-of-order events', 'windowing'],
    category: 'data',
    summary:
      "Event time is when something actually happened (a timestamp in the event); a watermark is a stream processor's moving estimate that no more events older than a given time are expected, used to close windows and to decide what counts as late data.",
    depths: {
      0: md`
        You collect postcards, each stamped with the date it was written. The mail delivers them
        out of order and sometimes days late. You decide: "I will count a day's postcards once two
        days have passed after that date." That waiting rule is a watermark; postcards that arrive
        after you have counted are "late".
      `,
      1: md`
        Typical roles: per-minute or per-hour aggregations over clickstreams, IoT readings and
        transactions, where events arrive out of order and some arrive late.

        How to recognise it in code or config:
        - Spark: \`withWatermark("event_time", "10 minutes")\`, \`window(col("event_time"), "5 minutes")\`
        - Flink: \`WatermarkStrategy.forBoundedOutOfOrderness(...)\`, \`assignTimestampsAndWatermarks\`,
          \`allowedLateness\`, side outputs for late data, \`withIdleness\`
        - Beam: \`AfterWatermark\` triggers, \`with_allowed_lateness\`
        - timestamp extractors that read a field from the event instead of using the current time

        A watermark setting in code shows *configured* lateness handling; it does not prove how late
        real data is at runtime.
      `,
      2: md`
        Illustrative example (Spark Structured Streaming):

        ~~~python
        from pyspark.sql import functions as F

        # events: streaming DataFrame with columns user_id, event_time (timestamp)
        counts = (events
                  .withWatermark("event_time", "10 minutes")            # tolerate 10 min of lateness
                  .groupBy(F.window("event_time", "5 minutes"), "user_id")
                  .count())

        query = (counts.writeStream
                 .outputMode("append")                 # emit each window once the watermark passes it
                 .format("parquet")
                 .option("path", "s3://lake/user_counts/")
                 .option("checkpointLocation", "s3://chk/user_counts/")
                 .start())
        ~~~

        Events older than the watermark when they arrive may be dropped; state for closed windows is freed.
      `,
      3: md`
        Mechanism (bounded out-of-orderness): the watermark trails the maximum event time seen by
        the allowed delay, e.g. W = max_event_time − 10 min. A window [s, e) is finalised and emitted
        when W ≥ e. An event with timestamp t that arrives when t < W is **late**: depending on the
        engine and configuration it is dropped, sent to a side output, or used to update an
        already-emitted result within an allowed-lateness period. Watermarks propagate through the
        job; with several input partitions the operator's watermark is the **minimum** of its inputs,
        so one idle partition can hold everything back (hence idleness settings).
      `,
      4: md`
        Let each event e carry timestamp τ(e). A window w = [s, e) contains events with s ≤ τ < e.
        A watermark is a monotonically non-decreasing function W(t) of processing time t asserting
        (heuristically or exactly) that no future event will have τ < W(t).

        - Window w is complete (emitted) once W(t) ≥ end(w)
        - Event e is late iff τ(e) < W(t_arrival)
        - Combined watermark of inputs i: W = minᵢ Wᵢ

        Perfect watermarks are possible only with full knowledge of the sources; in practice they are
        heuristics (Dataflow model, Akidau et al., VLDB 2015).
        Prerequisites: batch vs streaming, message brokers.
      `,
      5: md`
        Expert considerations:
        - **Completeness vs latency**: a larger allowed delay captures more late events but delays
          results and keeps more state in memory.
        - **Idle or skewed partitions** stall the watermark; configure idleness detection.
        - **Bad timestamps**: producer clock skew or future-dated events can push watermarks ahead and
          make valid data "late"; validate and clamp timestamps.
        - **Explicit late-data policy**: decide and document whether late events are dropped, corrected
          later, or reconciled in batch.
        - **Processing-time logic is not replayable**: re-running a job over historical data gives
          different results unless computations use event time.
      `,
    },
    prerequisites: ['concept:batch-vs-streaming', 'concept:message-brokers'],
    related: ['concept:checkpointing-and-recovery', 'concept:idempotency-and-deduplication', 'concept:data-lineage'],
    alternatives: [],
    misconceptions: [
      "A watermark is a timestamp stored inside each event; it is a property of the stream's progress computed by the processor.",
      "Watermarks guarantee there will be no late data; they are usually heuristics, so late events must still be handled.",
      "Processing-time windows give the same results when a job is replayed; they depend on when data happened to be processed.",
    ],
    tradeoffs: [
      "Longer allowed lateness improves completeness at the cost of higher latency and more state.",
      "Dropping late data keeps results simple and fast; updating results for late data is more accurate but requires downstream systems that accept corrections.",
      "Event-time processing is replayable and correct for out-of-order data but more complex than processing-time logic.",
    ],
    failureModes: [
      "An idle Kafka partition stalls the global watermark so windows never close and no output appears.",
      "Producer clock skew marks legitimate events as late and silently drops them.",
      "Aggregations without watermarks keep state forever and eventually run out of memory.",
    ],
    references: [
      { title: 'Apache Flink documentation', url: 'https://nightlies.apache.org/flink/flink-docs-stable/', kind: 'official' },
      { title: 'Apache Beam programming guide', url: 'https://beam.apache.org/documentation/programming-guide/', kind: 'official' },
      { title: 'Apache Spark documentation', url: 'https://spark.apache.org/docs/latest/', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:event-time-and-watermarks:1',
        prompt: 'What does withWatermark("event_time", "10 minutes") tell Spark?',
        options: [
          'Process the stream every 10 minutes',
          'Expect events up to about 10 minutes late relative to the latest event time seen; older ones may be dropped and their state cleaned up',
          'Delete events older than 10 minutes from Kafka',
          'Add 10 minutes to every timestamp',
        ],
        answerIndex: 1,
        explanation: 'The watermark trails the max event time by the threshold; windows close and state is freed once it passes them.',
        depth: 2,
      },
      {
        id: 'check:event-time-and-watermarks:2',
        prompt: 'An operator reads from three partitions whose watermarks are 12:05, 12:07 and 11:40. What is the operator’s watermark?',
        options: ['12:07', '12:05', '11:40', 'The average, about 11:57'],
        answerIndex: 2,
        explanation: 'The combined watermark is the minimum, so the slowest (or idle) partition holds progress back.',
        depth: 3,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:idempotency-and-deduplication',
    name: 'Idempotency and deduplication',
    aliases: ['idempotent', 'idempotency key', 'deduplication', 'dedup', 'upsert', 'exactly-once processing', 'effectively-once'],
    category: 'data',
    summary:
      "An idempotent operation has the same effect whether applied once or many times; deduplication detects repeated messages or requests (by id or key) so retries and at-least-once delivery do not cause duplicate effects.",
    depths: {
      0: md`
        Pressing the lift button five times does not call five lifts — it calls one. That is
        idempotency: repeating the action does not change the result. Systems need it because
        networks sometimes deliver the same request twice.
      `,
      1: md`
        Typical roles: payment and order APIs accepting idempotency keys, message consumers that
        skip already-processed message ids, and pipeline loads that upsert instead of append.

        How to recognise it in code:
        - an \`Idempotency-Key\` header, \`request_id\`/\`dedup_key\`/\`message_id\` columns with unique constraints
        - SQL \`ON CONFLICT DO NOTHING\` / \`DO UPDATE\`, \`INSERT OR IGNORE\`, \`MERGE\`
        - a \`processed_messages\` table checked inside the same transaction as the side effect
        - Kafka producer \`enable.idempotence=true\`; Spark \`dropDuplicates([...])\` with a watermark
      `,
      2: md`
        Illustrative example (dedup marker and effect committed atomically, SQLite):

        ~~~python
        import sqlite3

        db = sqlite3.connect("app.db")
        db.execute("CREATE TABLE IF NOT EXISTS processed (message_id TEXT PRIMARY KEY)")
        db.execute("CREATE TABLE IF NOT EXISTS balances (account TEXT PRIMARY KEY, amount INTEGER NOT NULL)")

        def handle(msg: dict) -> None:
            with db:  # one transaction: commits on success, rolls back on error
                cur = db.execute("INSERT OR IGNORE INTO processed (message_id) VALUES (?)", (msg["id"],))
                if cur.rowcount == 0:
                    return  # duplicate delivery -> skip
                db.execute("UPDATE balances SET amount = amount + ? WHERE account = ?",
                           (msg["delta"], msg["account"]))
        ~~~

        Because the marker and the balance change commit together, a crash cannot record one without the other.
      `,
      3: md`
        Some operations are naturally idempotent (\`SET status = 'shipped'\`, HTTP PUT of a full
        resource, DELETE); others are not (\`balance = balance + 10\`, POST to create). Ways to make
        non-idempotent work safe:
        - **Client-generated ids** or **idempotency keys**: the server stores the key with the result and
          returns the stored result on repeats
        - **Upserts / conditional writes**: write by natural key, or only if a version matches
        - **Dedup tables or windows**: remember processed ids (often with a time-to-live)

        The dedup record must be written atomically with the effect; otherwise a crash between them
        causes loss or duplication.
      `,
      4: md`
        A function f is idempotent iff f(f(x)) = f(x). For message processing, the goal is that the
        final state depends only on the **set** of distinct message ids processed, not on how many times
        each was delivered.

        "Exactly-once effect" = at-least-once delivery + idempotent (or deduplicated) processing.
        RFC 9110 defines GET, HEAD, PUT, DELETE, OPTIONS and TRACE as idempotent HTTP methods; POST and
        PATCH are not idempotent by definition.

        Prerequisite: retries and backoff (the main reason duplicates occur).
      `,
      5: md`
        Expert considerations:
        - **Bounded dedup state**: keeping every id forever is costly; time-windowed dedup lets duplicates
          that arrive after the window through — size the window to the maximum redelivery delay.
        - **Key misuse**: the same idempotency key with a different payload should be rejected, not
          silently answered with the old result.
        - **External side effects** (emails, third-party APIs) are outside your transaction; pass
          idempotency keys downstream or use an outbox pattern.
        - **Ordering**: idempotent but out-of-order updates can still regress state; use versions or
          timestamps to reject stale writes.
        - **Content hashes as keys** can collapse legitimately repeated events (two identical purchases).
      `,
    },
    prerequisites: ['concept:retries-and-backoff'],
    related: [
      'concept:message-brokers',
      'concept:database-transactions',
      'concept:checkpointing-and-recovery',
      'concept:etl-pipelines',
      'concept:http',
    ],
    alternatives: [],
    misconceptions: [
      "Idempotent means 'has no side effects'; it means repeating the operation has the same effect as doing it once.",
      "If the broker promises exactly-once delivery, consumers never need deduplication; side effects outside the broker can still repeat.",
      "Checking 'already processed?' and then processing in separate steps is safe; without atomicity, concurrent or crashing workers break it.",
    ],
    tradeoffs: [
      "Storing dedup records gives strong protection but costs storage and a lookup per message.",
      "Time-windowed dedup bounds storage but lets very late duplicates through.",
      "Designing naturally idempotent operations (set-based writes) is simplest but not always possible for counters or transfers.",
    ],
    failureModes: [
      "Double charges or duplicate emails after a client retries a timed-out POST without an idempotency key.",
      "Dedup marker written in a different transaction from the effect, losing messages after a crash.",
      "Expired dedup entries letting a late redelivery be applied twice.",
    ],
    references: [
      { title: 'Idempotence (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Idempotence', kind: 'reference' },
      { title: 'RFC 9110: HTTP Semantics (idempotent methods)', url: 'https://www.rfc-editor.org/rfc/rfc9110', kind: 'official' },
      { title: 'Apache Kafka documentation', url: 'https://kafka.apache.org/documentation/', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:idempotency-and-deduplication:1',
        prompt: 'Which operation is idempotent?',
        options: [
          'UPDATE orders SET status = \'shipped\' WHERE id = 7',
          'UPDATE counters SET n = n + 1 WHERE id = 7',
          'INSERT INTO events (payload) VALUES (...) with an auto-increment id',
          'Sending a "welcome" email',
        ],
        answerIndex: 0,
        explanation: 'Setting a value to a fixed result gives the same state no matter how many times it runs; increments and inserts do not.',
        depth: 3,
      },
      {
        id: 'check:idempotency-and-deduplication:2',
        prompt: 'Why should the "processed message id" record be written in the same transaction as the message’s effect?',
        options: [
          'It makes the database faster',
          'So a crash cannot leave the effect applied without the marker (causing a duplicate) or the marker without the effect (losing the message)',
          'Because databases require it',
          'To avoid needing a primary key',
        ],
        answerIndex: 1,
        explanation: 'Atomicity ties the dedup decision to the effect, closing the gap where a crash would break exactly-once effects.',
        depth: 5,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:data-lineage',
    name: 'Data lineage',
    aliases: ['lineage', 'data provenance', 'upstream/downstream dependencies', 'impact analysis', 'OpenLineage'],
    category: 'data',
    summary:
      "The record of where data came from and how it was transformed and moved: a graph from sources through jobs to downstream tables, reports and models.",
    depths: {
      0: md`
        A food label that traces vegetables from the farm, through the packing plant and the truck,
        to the supermarket shelf. Data lineage does the same for numbers on a dashboard: which
        sources and steps produced them.
      `,
      1: md`
        Typical roles: impact analysis ("which dashboards break if I rename this column?"),
        root-cause analysis of wrong numbers, compliance (where personal data flows), and
        reproducibility (which dataset version trained this model).

        How to recognise it in code:
        - dbt \`ref()\` and \`source()\` calls, from which dbt builds a lineage graph
        - Airflow datasets/assets declared as task inlets/outlets; OpenLineage integrations and events
        - SQL of the form \`INSERT INTO target SELECT ... FROM source\` and file paths read then written
        - ML tracking that logs dataset versions alongside models (e.g. experiment-tracking tools)
      `,
      2: md`
        Illustrative example (recording job inputs/outputs and querying the graph):

        ~~~python
        import networkx as nx

        lineage = nx.DiGraph()

        def record(job: str, inputs: list[str], outputs: list[str]) -> None:
            for src in inputs:
                lineage.add_edge(src, job)
            for dst in outputs:
                lineage.add_edge(job, dst)

        record("clean_orders", ["raw.orders"], ["staging.orders"])
        record("daily_revenue", ["staging.orders", "raw.fx_rates"], ["mart.revenue"])

        nx.ancestors(lineage, "mart.revenue")      # everything upstream (root-cause analysis)
        nx.descendants(lineage, "raw.orders")      # everything downstream (impact analysis)
        ~~~
      `,
      3: md`
        Ways to capture lineage:
        - **Static**: parse SQL and code to find reads and writes (what a code-analysis tool can do);
          misses paths decided at runtime.
        - **Runtime**: instrumented jobs emit events describing actual inputs and outputs (e.g. the
          OpenLineage standard); misses jobs that are not instrumented.
        - **Declared**: humans or configs state dependencies; can drift from reality.

        Granularity ranges from dataset/table level to column level to row-level provenance; finer
        levels cost more to capture and store.
      `,
      4: md`
        Model lineage as a directed graph G = (V, E) with V = datasets ∪ jobs and edges
        dataset → job (read) and job → dataset (write). Then

        - upstream(x) = ancestors of x (all nodes with a path to x)
        - downstream(x) = descendants of x (reachability / transitive closure)

        Row-level provenance has a formal theory in databases ("Provenance Semirings", Green,
        Karvounarakis and Tannen, PODS 2007), which annotates query results with how they were derived.
        Prerequisites: ETL pipelines, graphs and graph theory.
      `,
      5: md`
        Expert considerations:
        - **Label the source of each edge**: statically inferred, runtime-observed, or declared — they
          disagree in practice (dynamic SQL, config-driven paths, dead code).
        - **Coverage gaps** must be visible: an uninstrumented job silently breaks the chain.
        - **Column-level lineage** is far more useful for impact analysis but expensive and hard to get
          right through complex SQL (UDFs, \`SELECT *\`).
        - **Lineage drifts** as code changes; tie lineage to revisions or run ids.
        - **Privacy**: lineage metadata itself can reveal sensitive system structure.
      `,
    },
    prerequisites: ['concept:etl-pipelines', 'concept:graphs-and-graph-theory'],
    related: ['concept:workflow-orchestration', 'concept:dataframes', 'concept:sql'],
    alternatives: [],
    misconceptions: [
      "Lineage is just documentation; useful lineage is generated from code or runtime events and queried as a graph.",
      "Static analysis of code gives complete lineage; dynamically built SQL and runtime configuration are invisible to it.",
      "Table-level lineage tells you exactly which columns a change affects.",
    ],
    tradeoffs: [
      "Static lineage needs no runtime changes but misses dynamic behaviour; runtime lineage is accurate for what ran but requires instrumentation.",
      "Column-level lineage enables precise impact analysis but costs more to compute and maintain.",
      "Centralised lineage catalogues give one view but must be kept in sync with fast-changing code.",
    ],
    failureModes: [
      "Missing edges for dynamically generated SQL, leading to false 'safe to change' conclusions.",
      "Stale lineage after refactors pointing engineers at tables that are no longer used.",
      "Conflating declared lineage with what actually ran, hiding broken or skipped jobs.",
    ],
    references: [
      { title: 'Data lineage (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Data_lineage', kind: 'reference' },
      { title: 'OpenLineage', url: 'https://openlineage.io/', kind: 'official' },
      { title: 'dbt documentation', url: 'https://docs.getdbt.com/', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:data-lineage:1',
        prompt: 'You plan to rename a column in raw.orders. Which lineage query tells you what might break?',
        options: [
          'Upstream (ancestors) of raw.orders',
          'Downstream (descendants) of raw.orders',
          'The row count of raw.orders',
          'The file size of raw.orders',
        ],
        answerIndex: 1,
        explanation: 'Impact analysis follows edges downstream to every dataset, report and model that depends on the table.',
        depth: 1,
      },
      {
        id: 'check:data-lineage:2',
        prompt: 'Why can lineage derived purely from static code analysis be incomplete?',
        options: [
          'Static analysis cannot read SQL',
          'Table names built at runtime (dynamic SQL, configuration) are not visible in the code text',
          'Lineage requires a graph database',
          'It is always complete',
        ],
        answerIndex: 1,
        explanation: 'Runtime-determined inputs and outputs must be marked as gaps or captured via runtime lineage events.',
        depth: 5,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:dataframes',
    name: 'DataFrames',
    aliases: ['DataFrame', 'pandas', 'Polars', 'Spark DataFrame', 'tabular data', 'data.frame'],
    category: 'data',
    summary:
      "In-memory tables with named, typed columns and a rich API for filtering, joining, grouping and reshaping data (pandas, Polars, Spark DataFrames, R data.frame).",
    depths: {
      0: md`
        A spreadsheet that you control with code instead of mouse clicks: you can say "keep only
        June's orders, add a total column, and sum by country", and it happens in one go, the same
        way every time.
      `,
      1: md`
        Typical roles: data preparation for ML, analysis notebooks, transformations in ETL jobs, and
        building report tables.

        How to recognise them in code:
        - \`import pandas as pd\`, \`pd.read_csv\`, \`df[...]\`, \`.loc\`, \`.groupby().agg()\`, \`.merge()\`, \`.pivot_table()\`
        - \`import polars as pl\`, \`pl.col(...)\`, \`.lazy()\`, \`.collect()\`
        - Spark: \`spark.read\`, \`.withColumn\`, \`.filter\`, \`.groupBy\`, \`F.col\`
      `,
      2: md`
        Illustrative example:

        ~~~python
        import pandas as pd

        orders = pd.DataFrame({"order_id": [1, 2, 3, 4],
                               "customer_id": [10, 10, 11, 12],
                               "amount": [30.0, 12.5, 99.0, 5.0]})
        customers = pd.DataFrame({"customer_id": [10, 11, 12],
                                  "country": ["DE", "FR", "DE"]})

        report = (orders
                  .merge(customers, on="customer_id", how="left", validate="many_to_one")
                  .assign(is_large=lambda d: d["amount"] > 50)
                  .groupby("country", as_index=False)
                  .agg(revenue=("amount", "sum"), orders=("order_id", "count")))
        # SQL equivalent: SELECT country, SUM(amount), COUNT(order_id) FROM orders JOIN customers ... GROUP BY country
        ~~~

        \`validate="many_to_one"\` makes pandas raise if the join keys are unexpectedly duplicated.
      `,
      3: md`
        DataFrames are **columnar**: each column is a typed array (NumPy arrays or Apache Arrow
        buffers), so operations on whole columns run in optimised native code (**vectorisation**)
        instead of Python loops. pandas aligns rows by an **index**; Polars and Spark can be **lazy**,
        building a query plan that an optimiser rewrites (predicate pushdown, projection pruning)
        before execution. Recent pandas versions adopt Copy-on-Write semantics, which changes when
        modifying a derived frame affects the original — check the version a project pins.
      `,
      4: md`
        A DataFrame is close to a relation from relational algebra (a bag of typed tuples), plus an
        order and (in pandas) an index. Core operations map to relational operators:

        - filter → selection σ; choose columns → projection π
        - merge/join → join ⋈; groupby-aggregate → grouping γ
        - concat → union (bag semantics)

        Hash joins run in expected O(n + m) time; sorting is O(n log n). Prerequisite: data structures
        (arrays, hash maps). Related: SQL expresses the same operations declaratively.
      `,
      5: md`
        Expert considerations:
        - **Memory**: pandas loads everything into RAM and intermediate copies multiply usage; use
          chunking, Arrow-backed dtypes, Polars, DuckDB or Spark for larger data.
        - **Row-wise \`apply\`/loops** are slow; prefer vectorised expressions.
        - **Types**: missing values can turn integer columns into floats; object dtype strings are slow;
          time zones need explicit handling.
        - **Join explosions**: duplicate keys multiply rows; validate join cardinality.
        - **Reproducibility**: implicit index alignment and chained assignment produce subtle bugs.
      `,
    },
    prerequisites: ['concept:data-structures'],
    related: ['concept:sql', 'concept:etl-pipelines', 'concept:descriptive-statistics', 'concept:machine-learning-basics'],
    alternatives: ['concept:sql'],
    misconceptions: [
      "df.apply is vectorised; it calls a Python function per row or column and is often slow.",
      "A merge never changes the number of rows of the left table; duplicate keys on the right multiply rows.",
      "NaN == NaN is True; NaN compares unequal to everything, so use isna()/notna().",
    ],
    tradeoffs: [
      "In-memory DataFrames are fast and interactive but limited by RAM; distributed DataFrames scale out at the cost of overhead and complexity.",
      "Eager execution (pandas) is easy to debug; lazy execution (Polars lazy, Spark) optimises whole queries but defers errors.",
      "DataFrame code is flexible and testable in Python; SQL is portable and lets the database optimise and scale.",
    ],
    failureModes: [
      "Out-of-memory crashes when loading a dataset larger than available RAM.",
      "Silent row duplication from many-to-many joins inflating sums.",
      "Integer IDs becoming floats (e.g. 1234.0) after missing values appear, breaking downstream joins.",
    ],
    references: [
      { title: 'pandas documentation', url: 'https://pandas.pydata.org/docs/', kind: 'official' },
      { title: 'pandas.DataFrame reference', url: 'https://pandas.pydata.org/docs/reference/api/pandas.DataFrame.html', kind: 'official' },
      { title: 'Apache Arrow documentation', url: 'https://arrow.apache.org/docs/', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:dataframes:1',
        prompt: 'You merge orders (1,000 rows) with a customers table in which some customer_id values appear twice. What can happen?',
        options: [
          'pandas automatically removes duplicates',
          'The result can have more than 1,000 rows because matching duplicates multiply rows',
          'The merge always fails',
          'The result always has exactly 1,000 rows',
        ],
        answerIndex: 1,
        explanation: 'Each order matches every duplicate key row; validate="many_to_one" would catch it.',
        depth: 2,
      },
      {
        id: 'check:dataframes:2',
        prompt: 'Why is df["a"] * 2 usually much faster than looping over rows in Python?',
        options: [
          'It uses a GPU automatically',
          'The column is a typed array processed in optimised native code (vectorisation)',
          'It skips rows with missing values',
          'pandas caches all results',
        ],
        answerIndex: 1,
        explanation: 'Columnar typed arrays let the whole operation run in compiled code without per-row interpreter overhead.',
        depth: 3,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:workflow-orchestration',
    name: 'Workflow orchestration',
    aliases: ['Airflow', 'Dagster', 'Prefect', 'Argo Workflows', 'DAG scheduler', 'job scheduler', 'pipeline orchestration'],
    category: 'data',
    summary:
      "Scheduling and coordinating multi-step jobs as a dependency graph (usually a DAG) with schedules, retries, backfills and monitoring — for example with Airflow, Dagster, Prefect or Argo.",
    depths: {
      0: md`
        A conductor does not play every instrument; they tell each section when to start, and the
        violins wait until the intro is done. A workflow orchestrator conducts data jobs: it starts
        each step at the right time, waits for the steps it depends on, and retries when one stumbles.
      `,
      1: md`
        Typical roles: daily data pipelines, ML training and evaluation pipelines, report generation,
        and maintenance jobs.

        How to recognise it in code:
        - Airflow: \`with DAG(...)\` or \`@dag\`/\`@task\`, dependency operators \`a >> b\`, \`schedule=\`,
          \`retries=\`, \`catchup=\`, sensors
        - Dagster: \`@asset\`, \`@op\`, \`@job\`, schedules and sensors; Prefect: \`@flow\`, \`@task\`
        - Argo/Kubernetes YAML with \`dag:\` and \`dependencies:\`
        - implicit orchestration: cron entries calling scripts in sequence
      `,
      2: md`
        Illustrative example (Airflow TaskFlow API):

        ~~~python
        from datetime import datetime, timedelta
        from airflow.decorators import dag, task   # Airflow 3 also exposes these via airflow.sdk

        @dag(schedule="@daily", start_date=datetime(2024, 1, 1), catchup=False,
             default_args={"retries": 2, "retry_delay": timedelta(minutes=5)})
        def daily_sales():
            @task
            def extract() -> str:
                return "s3://raw/sales/latest.csv"     # pass references, not big data

            @task
            def transform(path: str) -> str:
                return "s3://staging/sales.parquet"

            @task
            def load(path: str) -> None:
                ...

            load(transform(extract()))   # dependencies inferred: extract -> transform -> load

        daily_sales()
        ~~~
      `,
      3: md`
        A scheduler periodically evaluates each workflow's schedule, creates a **run** for each data
        interval, and resolves task dependencies in topological order. Ready tasks are dispatched to
        executors or workers; task states (queued, running, success, failed, up-for-retry, skipped)
        are recorded in a metadata database. Retries re-run failed tasks; **backfills** create runs for
        past intervals; **sensors** wait for external conditions (a file, a partition).

        Because tasks may run more than once, each should be **idempotent** and write its outputs
        atomically for its interval.
      `,
      4: md`
        A workflow is a DAG G = (V, E). Any topological ordering is a valid sequential execution.
        With unlimited workers, the minimum completion time equals the length of the **critical path**
        (the longest weighted path through the DAG); the maximum useful parallelism at a point is
        bounded by the size of the largest set of mutually independent tasks (an antichain).

        Prerequisites: ETL pipelines, graphs and graph theory.
      `,
      5: md`
        Expert considerations:
        - **Orchestrator ≠ compute engine**: heavy processing belongs in Spark, a warehouse or a
          container job; workers should mostly coordinate.
        - **Passing data**: small metadata between tasks is fine; large data via the orchestrator's
          messaging (e.g. XCom) is an anti-pattern — pass references to storage.
        - **Time semantics**: the logical date / data interval differs from wall-clock run time;
          misunderstandings cause off-by-one-day bugs. \`catchup\` can unexpectedly create many runs.
        - **Retries are only safe for idempotent tasks**.
        - **Cyclic or highly dynamic control flow** (e.g. LLM agents that loop) fits stateful agent
          graphs better than DAG schedulers; simple fixed schedules may only need cron.
      `,
    },
    prerequisites: ['concept:etl-pipelines', 'concept:graphs-and-graph-theory'],
    related: [
      'concept:checkpointing-and-recovery',
      'concept:retries-and-backoff',
      'concept:agent-orchestration-graphs',
      'concept:data-lineage',
      'concept:ci-cd',
      'concept:batch-vs-streaming',
    ],
    alternatives: ['concept:event-driven-architecture', 'concept:agent-orchestration-graphs'],
    misconceptions: [
      "Airflow (or any orchestrator) processes the data itself; it schedules and monitors tasks that do the processing.",
      "A DAG workflow runs only once; it creates a run per schedule interval and can backfill past intervals.",
      "Configuring retries makes tasks safe; retries of non-idempotent tasks duplicate side effects.",
    ],
    tradeoffs: [
      "Central orchestration gives visibility, retries and backfills but adds a critical service to operate.",
      "Fine-grained tasks improve retry granularity and observability but add scheduling overhead.",
      "Scheduled (time-based) runs are predictable; event-driven triggers react faster but are harder to reason about.",
    ],
    failureModes: [
      "Non-idempotent tasks producing duplicates when retried or backfilled.",
      "Unexpected mass backfill when catchup is enabled on a DAG with an old start date.",
      "Scheduler or metadata-database overload from very large or dynamically generated DAGs.",
    ],
    references: [
      { title: 'Apache Airflow documentation', url: 'https://airflow.apache.org/docs/', kind: 'official' },
      { title: 'Directed acyclic graph (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Directed_acyclic_graph', kind: 'reference' },
    ],
    checks: [
      {
        id: 'check:workflow-orchestration:1',
        prompt: 'In an Airflow DAG file, what does extract >> transform mean?',
        options: [
          'extract writes its output into transform’s code',
          'transform runs only after extract succeeds',
          'Both tasks run in parallel',
          'extract is retried by transform',
        ],
        answerIndex: 1,
        explanation: 'The >> operator declares a dependency edge: the downstream task waits for the upstream one.',
        depth: 1,
      },
      {
        id: 'check:workflow-orchestration:2',
        prompt: 'With unlimited workers, what determines the minimum completion time of a workflow DAG?',
        options: ['The number of tasks', 'The critical path (longest dependency chain by duration)', 'The number of edges', 'The schedule interval'],
        answerIndex: 1,
        explanation: 'Tasks on the longest chain must run one after another regardless of available parallelism.',
        depth: 4,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:checkpointing-and-recovery',
    name: 'Checkpointing and recovery',
    aliases: ['checkpoint', 'savepoint', 'checkpointLocation', 'state snapshot', 'resume', 'fault tolerance', 'checkpointer'],
    category: 'data',
    summary:
      "Periodically persisting the progress and state of a long-running computation (source offsets, operator state, model weights, workflow state) so that after a failure it resumes from the last checkpoint instead of starting over.",
    depths: {
      0: md`
        Video games save your progress at checkpoints. If you lose, you restart from the last save,
        not from the very beginning. Long computer jobs do the same — but only if someone actually
        set up the saving.
      `,
      1: md`
        Typical roles: streaming jobs that must survive restarts, long ML training runs, Kafka
        consumers tracking how far they have read, and stateful agent or workflow graphs that can
        pause and resume.

        How to recognise it in code or config:
        - Spark \`option("checkpointLocation", ...)\`; Flink \`env.enable_checkpointing(...)\`/\`enableCheckpointing\`, savepoints
        - Kafka consumer \`commit()\` / committed offsets
        - ML: \`torch.save({...state_dict...})\`, Keras/Lightning \`ModelCheckpoint\` callbacks, \`resume_from_checkpoint\`
        - agent frameworks: a checkpointer object passed when compiling a graph, plus a thread/session id

        **Honesty rule**: a framework *supporting* checkpointing does not mean a project *uses* it.
        Only configuration or code that enables it (and a durable storage location) is evidence; an
        in-memory checkpointer does not survive a process restart.
      `,
      2: md`
        Illustrative example (resumable PyTorch training with an atomic checkpoint write):

        ~~~python
        import os
        import torch

        def save_checkpoint(path, model, optimizer, epoch):
            tmp = path + ".tmp"
            torch.save({"epoch": epoch,
                        "model": model.state_dict(),
                        "optimizer": optimizer.state_dict()}, tmp)
            os.replace(tmp, path)          # atomic rename: never leaves a half-written checkpoint

        def load_checkpoint(path, model, optimizer) -> int:
            if not os.path.exists(path):
                return 0                   # fresh start
            ckpt = torch.load(path)        # only load checkpoints you trust (pickle-based format)
            model.load_state_dict(ckpt["model"])
            optimizer.load_state_dict(ckpt["optimizer"])
            return ckpt["epoch"] + 1       # resume with the next epoch
        ~~~
      `,
      3: md`
        A useful checkpoint must be **consistent**: the saved input position and the saved state must
        correspond to the same point in the computation. Stream processors such as Flink use
        asynchronous barrier snapshotting (a variant of the Chandy–Lamport distributed snapshot):
        barriers flow with the data, and each operator snapshots its state when the barrier passes.
        On failure, the job restores the latest completed snapshot and rewinds sources to the saved
        offsets, replaying events since then.

        This gives exactly-once *state*; outputs written to external systems are only exactly-once if
        sinks are transactional or idempotent. Workflow and agent frameworks checkpoint after each step
        so a run can resume or be inspected, but steps after the checkpoint are re-executed.
      `,
      4: md`
        Recovery cost ≈ restart time + recomputation of the work done since the last completed
        checkpoint. With checkpoint interval τ, checkpoint cost C and mean time between failures M,
        Young's first-order approximation ("A first order approximation to the optimum checkpoint
        interval", 1974) gives the optimal interval τ* ≈ √(2·C·M).

        A distributed snapshot is a **consistent cut**: if the cut includes the receipt of a message,
        it also includes its sending. Prerequisite: idempotency and deduplication (replayed work must
        not duplicate effects).
      `,
      5: md`
        Expert considerations:
        - **Interval trade-off**: frequent checkpoints shorten recovery but cost I/O and can slow processing.
        - **State size** grows with keys and windows; large state makes checkpoints slow — use
          incremental checkpoints where supported and bound state with TTLs/watermarks.
        - **Compatibility**: code or schema changes can make old checkpoints unreadable; plan upgrades
          (savepoints, state migration) and version state schemas.
        - **Failure domains**: checkpoints stored on the same disk or node as the job do not survive that
          node's loss.
        - **Side effects replay**: emails or API calls made after the last checkpoint happen again on recovery.
        - **Security**: checkpoints may contain PII or secrets; pickle-based formats must never be loaded from
          untrusted sources.
        - **Configured ≠ exercised**: verify recovery by actually restarting from a checkpoint in tests.
      `,
    },
    prerequisites: ['concept:idempotency-and-deduplication'],
    related: [
      'concept:batch-vs-streaming',
      'concept:event-time-and-watermarks',
      'concept:message-brokers',
      'concept:workflow-orchestration',
      'concept:agent-orchestration-graphs',
      'concept:database-transactions',
    ],
    alternatives: [],
    misconceptions: [
      "A framework that supports checkpointing means the project has checkpointing; it must be explicitly configured with durable storage.",
      "Checkpointing gives exactly-once results end to end; external side effects can still repeat after recovery.",
      "More frequent checkpoints are always better; each checkpoint costs time and I/O.",
    ],
    tradeoffs: [
      "Short intervals reduce lost work but increase overhead; long intervals do the opposite.",
      "Durable remote storage survives node loss but is slower than local disk.",
      "Rich checkpoints (full state, optimizer, RNG) enable exact resumption but are larger and more fragile across code changes.",
    ],
    failureModes: [
      "No checkpoint configured, so a restarted streaming job reprocesses from the beginning or skips data.",
      "Corrupted or partially written checkpoint files after a crash during writing (avoid with atomic rename).",
      "Checkpoints incompatible with new code after a deploy, blocking recovery.",
      "Duplicate external side effects replayed after restoring an earlier checkpoint.",
    ],
    references: [
      { title: 'Apache Flink documentation', url: 'https://nightlies.apache.org/flink/flink-docs-stable/', kind: 'official' },
      { title: 'Apache Spark documentation', url: 'https://spark.apache.org/docs/latest/', kind: 'official' },
      { title: 'PyTorch documentation', url: 'https://pytorch.org/docs/stable/', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:checkpointing-and-recovery:1',
        prompt: 'A project imports an agent-graph framework that supports checkpointing, but its graph is compiled without any checkpointer. What can you conclude?',
        options: [
          'The project persists state between runs because the framework supports it',
          'Nothing in that code enables persistence; claiming checkpointing would be unsupported',
          'The framework checkpoints to disk by default in all cases',
          'The project must be using a database for state',
        ],
        answerIndex: 1,
        explanation: 'Capability is not configuration: only an explicitly configured checkpointer (with durable storage) is evidence of checkpointing.',
        depth: 1,
      },
      {
        id: 'check:checkpointing-and-recovery:2',
        prompt: 'After a streaming job restores from its last completed checkpoint, which work is executed again?',
        options: [
          'Nothing; recovery is instantaneous',
          'Everything since the job first started',
          'The events and processing that happened after the last completed checkpoint',
          'Only the failed record',
        ],
        answerIndex: 2,
        explanation: 'Sources are rewound to the checkpointed offsets, so events after that point are replayed — which is why sinks must be idempotent.',
        depth: 3,
      },
    ],
  }),
];
