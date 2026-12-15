/**
 * Curated concept cards: statistics and experimentation (BRD FR-10, FR-11, Scenario D).
 *
 * General knowledge only (source: 'curated'). Project-specific roles are produced separately as
 * ConceptInstances with evidence; nothing here claims anything about an analyzed repository.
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

export const statisticsConcepts: Concept[] = [
  // ---------------------------------------------------------------------------
  card({
    id: 'concept:probability-basics',
    name: 'Probability basics',
    aliases: ['probability', 'random variables', 'distributions', 'Bayes rule', 'conditional probability', 'expectation'],
    category: 'statistics',
    summary:
      "The mathematics of uncertainty: numbers between 0 and 1 assigned to events, with rules for combining them ('and', 'or', 'given') and for describing random quantities.",
    depths: {
      0: md`
        A weather forecast of "70% chance of rain" is a probability: on many days like today, it
        rains on about 7 out of 10. Probability is a way to talk precisely about things we are not
        sure of — coin flips, whether a user clicks, whether a server fails.
      `,
      1: md`
        Probability appears in applications as model outputs (class probabilities, softmax over
        tokens in an LLM), randomness (sampling, shuffling, experiment assignment, retry jitter),
        simulations, and risk estimates.

        How to recognise it in code:
        - \`random.random()\`, \`np.random.default_rng(seed)\`, \`Math.random()\`, \`random_state=42\`
        - \`predict_proba\`, \`softmax\`, \`sigmoid\`, \`log_prob\`, \`temperature\` (sampling sharpness)
        - thresholds such as \`if p > 0.5\` turning probabilities into decisions
      `,
      2: md`
        Illustrative example:

        ~~~python
        import numpy as np

        rng = np.random.default_rng(seed=7)        # seeded -> reproducible
        rolls = rng.integers(1, 7, size=100_000)   # simulate a fair die
        (rolls == 6).mean()                        # close to 1/6 ~ 0.1667

        # Probability that two dice sum to 7, by simulation vs exact (6/36):
        a, b = rng.integers(1, 7, size=(2, 100_000))
        ((a + b) == 7).mean()                      # close to 0.1667
        ~~~

        Seeds make simulations repeatable; Python's \`random\` and NumPy generators are not
        cryptographically secure (use the \`secrets\` module for tokens).
      `,
      3: md`
        A **random variable** maps outcomes to numbers; its **distribution** says how likely each
        value is: a probability mass function for discrete variables (Bernoulli, binomial, Poisson)
        or a density for continuous ones (normal, exponential). The **cumulative distribution
        function** F(x) = P(X ≤ x) works for both.

        Software generates randomness with pseudo-random number generators: deterministic
        algorithms that produce sequences which look random given a seed. The **law of large
        numbers** explains why simulation averages converge to true probabilities, and the
        **central limit theorem** explains why averages of many independent values look normal.
      `,
      4: md`
        Axioms (Kolmogorov): P(A) ≥ 0, P(Ω) = 1, and P(A ∪ B) = P(A) + P(B) for disjoint events.

        - General union: P(A ∪ B) = P(A) + P(B) − P(A ∩ B)
        - Conditional probability: P(A | B) = P(A ∩ B) / P(B), for P(B) > 0
        - Independence: P(A ∩ B) = P(A)·P(B)
        - Bayes' rule: P(A | B) = P(B | A)·P(A) / P(B)
        - Expectation: E[X] = Σ x·P(X = x); variance: Var(X) = E[(X − E[X])²]
        - Law of large numbers: the sample mean converges to E[X]; central limit theorem: for
          i.i.d. X with finite variance σ², √n(X̄ − μ)/σ approaches a standard normal distribution

        This is a foundation card with no prerequisites in the library.
      `,
      5: md`
        Expert considerations:
        - **Base rates** dominate conditional reasoning: a test with high sensitivity can still produce
          mostly false positives when the condition is rare.
        - **Calibration**: a classifier's \`predict_proba\` output is not automatically a calibrated
          probability; check reliability curves and calibrate (e.g. Platt scaling, isotonic regression).
        - **Independence assumptions** are often wrong in systems (correlated failures, users in the
          same household); multiplying probabilities that are not independent underestimates risk.
        - **Numerics**: multiplying many small probabilities underflows; work in log space.
      `,
    },
    prerequisites: [],
    related: ['concept:descriptive-statistics', 'concept:hypothesis-testing', 'concept:machine-learning-basics', 'concept:large-language-models'],
    alternatives: [],
    misconceptions: [
      "After five heads in a row, tails is 'due' (gambler's fallacy); independent fair flips stay at 0.5.",
      "P(A | B) equals P(B | A); confusing them (the prosecutor's fallacy) leads to wildly wrong conclusions.",
      "A model score of 0.9 means a 90% chance of being correct; that holds only if the model is calibrated.",
    ],
    tradeoffs: [
      "Simulation is easy to write and handles complex cases but gives approximate answers with sampling noise; exact formulas are precise but harder to derive.",
      "Seeded randomness makes results reproducible but can hide variability if only one seed is ever tested.",
      "Simple independence assumptions make models tractable but can badly underestimate joint risks.",
    ],
    failureModes: [
      "Using a non-cryptographic random generator for security tokens.",
      "Probability underflow to 0.0 when multiplying many small probabilities instead of summing log-probabilities.",
      "Treating uncalibrated model scores as probabilities when making cost-sensitive decisions.",
    ],
    references: [
      { title: 'Python random module', url: 'https://docs.python.org/3/library/random.html', kind: 'official' },
      { title: 'Probability theory (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Probability_theory', kind: 'reference' },
    ],
    checks: [
      {
        id: 'check:probability-basics:1',
        prompt: 'A fair coin has landed heads five times in a row. What is the probability the next flip is heads?',
        options: ['Less than 0.5, because tails is due', '0.5', 'More than 0.5, because heads is on a streak', '1/32'],
        answerIndex: 1,
        explanation: 'Flips of a fair coin are independent; past outcomes do not change the next one.',
        depth: 0,
      },
      {
        id: 'check:probability-basics:2',
        prompt:
          'A condition affects 1% of people. A test detects it 99% of the time and gives a false positive 5% of the time for healthy people. Roughly what is P(condition | positive test)?',
        options: ['99%', '95%', 'About 17%', '1%'],
        answerIndex: 2,
        explanation:
          'Bayes: 0.99×0.01 / (0.99×0.01 + 0.05×0.99) = 0.0099 / 0.0594 ≈ 0.17. The low base rate dominates.',
        depth: 4,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:descriptive-statistics',
    name: 'Descriptive statistics',
    aliases: ['summary statistics', 'mean', 'median', 'standard deviation', 'percentiles', 'p95', 'variance'],
    category: 'statistics',
    summary:
      "Numbers and plots that summarise a dataset's centre (mean, median), spread (variance, standard deviation, percentiles) and shape, without generalising beyond the data.",
    depths: {
      0: md`
        After a class test you might say "the average was 72, the middle student scored 75, and
        most scores were between 60 and 85". Those few numbers describe the whole class without
        listing every score. That is descriptive statistics.
      `,
      1: md`
        Typical roles: dashboards and reports, latency monitoring (p50/p95/p99), data profiling
        before modelling, feature scaling (subtract mean, divide by standard deviation), and metric
        summaries in experiment results.

        How to recognise it in code:
        - \`df.describe()\`, \`.mean()\`, \`.median()\`, \`.std()\`, \`.quantile([0.5, 0.95, 0.99])\`
        - \`np.percentile\`, \`statistics.mean\`, histogram/box-plot code
        - metric names like \`p95_latency_ms\`, \`avg_\`, \`stddev\`
      `,
      2: md`
        Illustrative example:

        ~~~python
        import numpy as np
        import pandas as pd

        latency = pd.Series([12, 15, 14, 13, 250, 16, 14, 15])   # one slow outlier (ms)
        latency.mean()                    # 43.6  -> pulled up by the outlier
        latency.median()                  # 14.5  -> typical request
        latency.quantile([0.5, 0.95])     # tail behaviour
        latency.describe()                # count, mean, std, min, quartiles, max

        np.std(latency.to_numpy())        # population std (ddof=0) by default
        latency.std()                     # sample std (ddof=1) by default in pandas
        ~~~

        The two \`std\` calls differ because NumPy and pandas default to different degrees-of-freedom
        corrections; pass \`ddof\` explicitly when it matters.
      `,
      3: md`
        - The mean is a single pass sum; the variance can be computed in one numerically stable pass
          with **Welford's algorithm** (naive "sum of squares minus square of sum" loses precision).
        - Exact percentiles need sorting (O(n log n)) or selection; for streams and large systems,
          approximate sketches (t-digest, HDR histograms) estimate quantiles in bounded memory.
        - Libraries offer several percentile **interpolation** methods, so two tools can report
          slightly different p95 values for the same data.
      `,
      4: md`
        For data x₁…x_n:

        - Mean: x̄ = (1/n) Σ x_i
        - Sample variance: s² = (1/(n − 1)) Σ (x_i − x̄)² (Bessel's correction makes it unbiased);
          standard deviation s = √s²
        - Median: the middle order statistic; q-quantile: value below which a fraction q of data lies
        - Interquartile range: IQR = Q₃ − Q₁ (robust spread)
        - Covariance: cov(x, y) = (1/(n − 1)) Σ (x_i − x̄)(y_i − ȳ); correlation r = cov(x, y)/(s_x s_y) ∈ [−1, 1]

        No prerequisites in the library; probability basics explains the population quantities these
        estimate.
      `,
      5: md`
        Expert considerations:
        - **Heavy tails**: the mean and standard deviation are dominated by outliers; use medians and
          high percentiles for latency and money-like metrics.
        - **Percentiles do not average**: the mean of per-server p99 values is not the fleet p99;
          merge histograms or sketches instead.
        - **Aggregation paradoxes**: Simpson's paradox can reverse a trend when groups are combined.
        - **Summaries hide shape**: datasets with identical means, variances and correlations can look
          completely different (Anscombe's quartet) — plot the data.
      `,
    },
    prerequisites: [],
    related: ['concept:probability-basics', 'concept:dataframes', 'concept:hypothesis-testing', 'concept:confidence-intervals'],
    alternatives: [],
    misconceptions: [
      "The mean is always the 'typical' value; in skewed data the median is often more representative.",
      "You can average p95 or p99 values across hosts or time windows to get the overall p95/p99.",
      "Standard deviation is computed the same way everywhere; NumPy defaults to ddof=0 while pandas defaults to ddof=1.",
      "A correlation near zero means no relationship; it only measures linear association.",
    ],
    tradeoffs: [
      "Means are efficient and easy to aggregate but are sensitive to outliers; medians and percentiles are robust but harder to merge across shards.",
      "Exact quantiles need all data; streaming sketches use little memory at the cost of bounded approximation error.",
      "A few summary numbers are easy to communicate but can hide multimodal or skewed distributions.",
    ],
    failureModes: [
      "Alerting on mean latency and missing tail regressions that affect a minority of users.",
      "Reporting averaged percentiles that do not correspond to any real percentile.",
      "Numerical precision loss when computing variance with the naive one-pass formula on large values.",
    ],
    references: [
      { title: 'Python statistics module', url: 'https://docs.python.org/3/library/statistics.html', kind: 'official' },
      { title: 'pandas.DataFrame.describe', url: 'https://pandas.pydata.org/docs/reference/api/pandas.DataFrame.describe.html', kind: 'official' },
      { title: 'NIST/SEMATECH e-Handbook of Statistical Methods', url: 'https://www.itl.nist.gov/div898/handbook/', kind: 'reference' },
    ],
    checks: [
      {
        id: 'check:descriptive-statistics:1',
        prompt: 'For an API latency objective that should protect most users from slow requests, which summary is usually most useful?',
        options: ['Mean latency', 'Minimum latency', 'A high percentile such as p95 or p99', 'The number of requests'],
        answerIndex: 2,
        explanation: 'Latency is heavy-tailed; the mean hides slow requests, while high percentiles track the experience of the slowest users.',
        depth: 1,
      },
      {
        id: 'check:descriptive-statistics:2',
        prompt: 'np.std(x) and pandas Series(x).std() return different values for the same data. Why?',
        options: [
          'One of them has a bug',
          'NumPy defaults to ddof=0 (population) and pandas to ddof=1 (sample)',
          'pandas drops the largest value',
          'NumPy uses the median instead of the mean',
        ],
        answerIndex: 1,
        explanation: 'The divisor is n for ddof=0 and n − 1 for ddof=1; pass ddof explicitly to make them agree.',
        depth: 2,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:hypothesis-testing',
    name: 'Hypothesis testing',
    aliases: ['significance testing', 'null hypothesis', 't-test', 'Welch t-test', 'statistical test', 'Type I error', 'power'],
    category: 'statistics',
    summary:
      "A procedure for deciding whether data give enough evidence against a default assumption (the null hypothesis), while controlling the rate of false positives.",
    depths: {
      0: md`
        A courtroom presumes innocence. The prosecution must bring evidence strong enough to reject
        that presumption. If the evidence is weak, the verdict is "not proven" — not "proven
        innocent". Hypothesis testing works the same way: assume "no effect", and only reject that
        when the data would be very surprising under it.
      `,
      1: md`
        Typical roles: analysing A/B tests, comparing two models' metrics, checking whether a data
        change shifted a distribution, and significance columns in regression reports.

        How to recognise it in code:
        - \`scipy.stats.ttest_ind\`, \`ttest_rel\`, \`mannwhitneyu\`, \`chi2_contingency\`, \`ks_2samp\`
        - \`statsmodels\` test functions and \`.summary()\` tables with p-values
        - constants such as \`alpha = 0.05\` and decisions like \`if p_value < alpha\`
      `,
      2: md`
        Illustrative example (Welch's two-sample t-test):

        ~~~python
        import numpy as np
        from scipy import stats

        rng = np.random.default_rng(0)
        control = rng.normal(loc=10.0, scale=2.0, size=500)
        treatment = rng.normal(loc=10.3, scale=2.5, size=500)

        result = stats.ttest_ind(treatment, control, equal_var=False)  # Welch: unequal variances
        result.statistic, result.pvalue
        alpha = 0.05            # chosen BEFORE looking at the data
        reject_null = result.pvalue < alpha
        ~~~

        \`equal_var=False\` selects Welch's test, the safer default when group variances may differ.
      `,
      3: md`
        Steps:
        1. State the null hypothesis H₀ (e.g. "means are equal") and the alternative H₁.
        2. Choose a test statistic and its distribution under H₀ — analytically (t, χ², z), or by
           simulation (permutation test, bootstrap).
        3. Fix the significance level α in advance, ideally with a power analysis to choose sample size.
        4. Compute the statistic and the p-value; reject H₀ if p < α.

        Errors: a **Type I error** rejects a true H₀ (rate α); a **Type II error** fails to reject a
        false H₀ (rate β). **Power** = 1 − β depends on effect size, noise and sample size.
      `,
      4: md`
        Welch's t statistic for two independent samples:

        t = (x̄₁ − x̄₂) / √(s₁²/n₁ + s₂²/n₂)

        with approximate degrees of freedom (Welch–Satterthwaite):

        ν ≈ (s₁²/n₁ + s₂²/n₂)² / [ (s₁²/n₁)²/(n₁ − 1) + (s₂²/n₂)²/(n₂ − 1) ]

        α = P(reject H₀ | H₀ true); power = P(reject H₀ | H₁ true) = 1 − β.
        Prerequisites: probability basics (distributions), descriptive statistics (means, variances).
      `,
      5: md`
        Expert considerations:
        - **Multiple comparisons**: testing many metrics or segments inflates false positives; use
          Bonferroni/Holm (family-wise error) or Benjamini–Hochberg (false discovery rate).
        - **Peeking / optional stopping**: repeatedly testing as data arrive and stopping at the first
          p < α inflates the Type I error rate; use fixed horizons or sequential methods designed for it.
        - **Unit of analysis**: observations must match the randomisation unit (users vs page views),
          or standard errors are too small.
        - **Statistical vs practical significance**: with huge samples, trivial effects become
          "significant"; report effect sizes with confidence intervals.
        - **Assumptions**: independence matters more than normality for large samples; use
          non-parametric or permutation tests when assumptions are doubtful.
      `,
    },
    prerequisites: ['concept:probability-basics', 'concept:descriptive-statistics'],
    related: ['concept:p-values', 'concept:confidence-intervals', 'concept:ab-testing', 'concept:llm-evaluation'],
    alternatives: ['concept:confidence-intervals'],
    misconceptions: [
      "Failing to reject the null hypothesis proves there is no effect; it may only mean the test lacked power.",
      "A significant result means the effect is large or important; significance says nothing about size.",
      "α is the probability that the null hypothesis is true; it is the false-positive rate when the null is true.",
    ],
    tradeoffs: [
      "Lower α reduces false positives but requires larger samples to keep the same power.",
      "Parametric tests (t-tests) are efficient when assumptions hold; non-parametric and permutation tests are more robust but can be less powerful or slower.",
      "Fixed-horizon tests are simple and valid when not peeked at; sequential methods allow early stopping at the cost of more complex analysis.",
    ],
    failureModes: [
      "Running many tests and reporting only the significant ones (p-hacking), producing false discoveries.",
      "Stopping an experiment as soon as p < 0.05, inflating the false-positive rate.",
      "Analysing per-event data when randomisation was per user, giving overconfident results.",
    ],
    references: [
      { title: 'SciPy statistical functions (scipy.stats)', url: 'https://docs.scipy.org/doc/scipy/reference/stats.html', kind: 'official' },
      { title: 'scipy.stats.ttest_ind', url: 'https://docs.scipy.org/doc/scipy/reference/generated/scipy.stats.ttest_ind.html', kind: 'official' },
      { title: "Welch's t-test (Wikipedia)", url: 'https://en.wikipedia.org/wiki/Welch%27s_t-test', kind: 'reference' },
    ],
    checks: [
      {
        id: 'check:hypothesis-testing:1',
        prompt: 'A test fails to reject the null hypothesis "the new design has no effect". What is the correct conclusion?',
        options: [
          'The new design definitely has no effect',
          'The data did not provide strong enough evidence of an effect; an effect may still exist',
          'The new design is worse',
          'The test was invalid',
        ],
        answerIndex: 1,
        explanation: 'Like "not proven" in court: absence of evidence is not evidence of absence, especially with low power.',
        depth: 0,
      },
      {
        id: 'check:hypothesis-testing:2',
        prompt: "When is Welch's t-test preferred over Student's equal-variance t-test?",
        options: [
          'When the two groups may have different variances',
          'When the data are categorical',
          'When the samples are paired',
          'When there are more than two groups',
        ],
        answerIndex: 0,
        explanation: "Welch's test does not assume equal variances and uses the Welch–Satterthwaite degrees of freedom.",
        depth: 4,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:p-values',
    name: 'p-values',
    aliases: ['p-value', 'statistical significance', 'pvalue', 'p < 0.05'],
    category: 'statistics',
    summary:
      "The probability, computed assuming the null hypothesis and the test's assumptions hold, of seeing a result at least as extreme as the one observed.",
    depths: {
      0: md`
        A p-value answers: "If nothing were really going on, how surprising would this result be?"
        A small p-value means "this would be quite surprising by chance alone". It does **not**
        tell you how likely it is that something is going on.
      `,
      1: md`
        p-values appear in experiment reports, model comparison scripts and regression output.

        How to recognise them in code:
        - \`result.pvalue\` from \`scipy.stats\` tests, \`model.pvalues\` in statsmodels
        - thresholds such as \`p < 0.05\`, \`significant = pval < alpha\`
        - report columns named \`p\`, \`p_value\`, \`sig\`, or star annotations (\`***\`)
      `,
      2: md`
        Illustrative example (permutation test, showing what a p-value means):

        ~~~python
        import numpy as np

        rng = np.random.default_rng(1)
        a = np.array([5.1, 4.9, 6.2, 5.8, 6.0, 5.5])
        b = np.array([4.2, 4.8, 5.0, 4.4, 4.9, 4.6])
        observed = a.mean() - b.mean()

        pooled = np.concatenate([a, b])
        diffs = []
        for _ in range(10_000):              # shuffle labels: simulates "no real difference"
            rng.shuffle(pooled)
            diffs.append(pooled[:6].mean() - pooled[6:].mean())
        p_value = np.mean(np.abs(diffs) >= abs(observed))   # two-sided
        ~~~

        The p-value is the share of "no-effect" worlds that produce a difference at least as large as
        the one observed.
      `,
      3: md`
        A test defines a statistic T and its distribution under H₀. The p-value is the tail
        probability beyond the observed value: one-sided tests use one tail, two-sided tests both.
        When H₀ is true and T is continuous, p-values are **uniformly distributed** between 0 and 1 —
        which is why, with α = 0.05, about 5% of tests of true nulls come out "significant".
      `,
      4: md`
        One-sided: p = P(T ≥ t_obs | H₀). Two-sided (symmetric T): p = P(|T| ≥ |t_obs| | H₀).

        If H₀ holds and T has a continuous distribution, then P(p ≤ u) = u for all u ∈ [0, 1], i.e.
        p ~ Uniform(0, 1). Rejecting when p ≤ α therefore gives a Type I error rate of exactly α.

        Prerequisites: hypothesis testing, probability basics.
      `,
      5: md`
        Expert considerations:
        - The American Statistical Association's 2016 statement on p-values (Wasserstein & Lazar)
          stresses that p-values do not measure the probability that a hypothesis is true or the size
          of an effect, and that decisions should not rest on a threshold alone.
        - **Forking paths**: flexible analysis choices (which metric, which segment, which outlier
          rule) made after seeing data make nominal p-values meaningless; pre-register the analysis.
        - **Sample size**: with very large n, negligible effects get tiny p-values; with small n, real
          effects often do not reach significance.
        - Report effect sizes and confidence intervals alongside p-values.
      `,
    },
    prerequisites: ['concept:hypothesis-testing', 'concept:probability-basics'],
    related: ['concept:confidence-intervals', 'concept:ab-testing'],
    alternatives: ['concept:confidence-intervals'],
    misconceptions: [
      "The p-value is the probability that the null hypothesis is true.",
      "1 − p is the probability that the result will replicate or that the alternative is true.",
      "p = 0.049 and p = 0.051 are meaningfully different findings; the evidence is nearly identical.",
      "A non-significant p-value shows there is no effect.",
    ],
    tradeoffs: [
      "A fixed threshold gives simple, auditable decisions but encourages binary thinking and threshold gaming.",
      "Exact or permutation p-values need fewer assumptions but cost more computation than analytic approximations.",
      "Corrections for multiple testing reduce false discoveries but also reduce power.",
    ],
    failureModes: [
      "Selective reporting of only significant results across many attempted analyses.",
      "Treating a tiny p-value from a huge dataset as evidence of a practically important effect.",
      "Using a test whose assumptions (e.g. independence) are violated, so the p-value is miscalibrated.",
    ],
    references: [
      { title: 'SciPy statistical functions (scipy.stats)', url: 'https://docs.scipy.org/doc/scipy/reference/stats.html', kind: 'official' },
      { title: 'p-value (Wikipedia)', url: 'https://en.wikipedia.org/wiki/P-value', kind: 'reference' },
    ],
    checks: [
      {
        id: 'check:p-values:1',
        prompt: 'Which statement correctly describes a p-value of 0.03?',
        options: [
          'There is a 3% chance the null hypothesis is true',
          'If the null hypothesis and test assumptions were true, a result at least this extreme would occur about 3% of the time',
          'There is a 97% chance the effect is real',
          'The effect size is 3%',
        ],
        answerIndex: 1,
        explanation: 'A p-value is computed assuming H₀; it is not a probability about H₀ itself.',
        depth: 0,
      },
      {
        id: 'check:p-values:2',
        prompt: 'If you run 100 independent tests where the null hypothesis is true in every case, about how many will have p < 0.05?',
        options: ['0', 'About 5', 'About 50', 'About 95'],
        answerIndex: 1,
        explanation: 'Under H₀, p-values are uniform on [0, 1], so about 5% fall below 0.05 by chance.',
        depth: 3,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:confidence-intervals',
    name: 'Confidence intervals',
    aliases: ['CI', '95% confidence interval', 'error bars', 'bootstrap interval', 'margin of error'],
    category: 'statistics',
    summary:
      "A range computed from data by a procedure that, across repeated samples, contains the true value a stated fraction of the time (for example 95%).",
    depths: {
      0: md`
        Imagine casting a net to catch a fish you cannot see. A wider net catches it more often.
        A "95% confidence interval" is a net-casting method that catches the true value in about
        95 out of 100 casts. It describes the reliability of the method, not one particular cast.
      `,
      1: md`
        Typical roles: reporting metrics with uncertainty ("lift +2.1%, 95% CI 0.4% to 3.8%"),
        error bars on charts, uncertainty for model accuracy on a test set, and experiment
        dashboards.

        How to recognise it in code:
        - \`conf_int()\` in statsmodels, \`stats.t.interval\`, \`scipy.stats.bootstrap\`
        - variables like \`ci_low\`, \`ci_high\`, \`margin\`, \`1.96 * se\`
        - bootstrap loops resampling with replacement
      `,
      2: md`
        Illustrative example:

        ~~~python
        import numpy as np
        from scipy import stats

        x = np.array([12.1, 11.8, 12.6, 13.0, 12.2, 11.9, 12.4, 12.8])
        mean, se = x.mean(), stats.sem(x)                 # standard error = s / sqrt(n)
        stats.t.interval(0.95, df=len(x) - 1, loc=mean, scale=se)

        # Distribution-free alternative: bootstrap
        res = stats.bootstrap((x,), np.mean, confidence_level=0.95)
        res.confidence_interval                            # (low, high)
        ~~~
      `,
      3: md`
        Most intervals have the form **estimate ± critical value × standard error**. The standard
        error shrinks like 1/√n, so quadrupling the sample roughly halves the width. The
        **bootstrap** approximates the sampling distribution by resampling the data with
        replacement many times. Intervals and tests are dual: a 95% interval for a difference
        excludes 0 exactly when the matching two-sided test rejects at α = 0.05.
      `,
      4: md`
        - Mean (unknown variance): x̄ ± t_(1−α/2, n−1) · s/√n
        - Large-sample normal approximation: estimate ± 1.96 · SE for 95%
        - Difference of two independent means: (x̄₁ − x̄₂) ± z · √(s₁²/n₁ + s₂²/n₂)
        - Proportion (Wald): p̂ ± z · √(p̂(1 − p̂)/n) — poor for small n or p̂ near 0 or 1; the Wilson
          interval behaves better

        Coverage statement: P(L(X) ≤ θ ≤ U(X)) = 1 − α over repeated samples X, for fixed θ.
        Prerequisites: descriptive statistics, probability basics.
      `,
      5: md`
        Expert considerations:
        - **Coverage depends on assumptions**: clustered or correlated observations (many events per
          user) make naive intervals too narrow; use cluster-robust errors or the delta method.
        - **Overlap is not a test**: two 95% intervals can overlap while the difference is still
          significant; compute the interval of the difference directly.
        - **Bootstrap limits**: unreliable for very small samples, extreme quantiles and heavy tails.
        - **Many intervals**: with dozens of metrics, some intervals will miss by chance; adjust or
          interpret accordingly.
      `,
    },
    prerequisites: ['concept:descriptive-statistics', 'concept:probability-basics'],
    related: ['concept:hypothesis-testing', 'concept:p-values', 'concept:ab-testing', 'concept:llm-evaluation'],
    alternatives: ['concept:p-values'],
    misconceptions: [
      "There is a 95% probability that the true value lies in this particular computed interval; in the frequentist sense, 95% describes the procedure over repeated samples.",
      "If two confidence intervals overlap, the difference is not significant.",
      "A 95% confidence interval contains 95% of the data points; that is a prediction or reference interval, not a confidence interval.",
    ],
    tradeoffs: [
      "Higher confidence levels give wider, less precise intervals.",
      "Analytic intervals are fast but rely on distributional assumptions; bootstrap intervals need fewer assumptions but more computation.",
      "Narrowing an interval requires more data: halving the width needs roughly four times the sample size.",
    ],
    failureModes: [
      "Using the Wald interval for rare-event proportions and reporting impossible bounds below 0 or above 1.",
      "Ignoring clustering and reporting intervals that are far too narrow.",
      "Comparing overlapping intervals instead of computing the interval of the difference.",
    ],
    references: [
      { title: 'scipy.stats.bootstrap', url: 'https://docs.scipy.org/doc/scipy/reference/generated/scipy.stats.bootstrap.html', kind: 'official' },
      { title: 'Confidence interval (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Confidence_interval', kind: 'reference' },
    ],
    checks: [
      {
        id: 'check:confidence-intervals:1',
        prompt: 'What does the "95%" in a 95% confidence interval describe?',
        options: [
          'The share of data points inside the interval',
          'How often the interval-building procedure captures the true value over repeated samples',
          'The probability the estimate is correct',
          'The accuracy of the measurement device',
        ],
        answerIndex: 1,
        explanation: 'Coverage is a property of the procedure: about 95 of 100 intervals built this way contain the true value.',
        depth: 0,
      },
      {
        id: 'check:confidence-intervals:2',
        prompt: 'Roughly how much more data do you need to halve the width of a confidence interval for a mean?',
        options: ['Twice as much', 'Four times as much', 'Ten times as much', 'Half as much'],
        answerIndex: 1,
        explanation: 'Width is proportional to 1/√n, so halving it requires 4× the sample size.',
        depth: 4,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:ab-testing',
    name: 'A/B testing',
    aliases: ['online controlled experiment', 'split test', 'randomized experiment', 'experimentation', 'feature experiment'],
    category: 'statistics',
    summary:
      "A randomised controlled experiment that compares variants (A vs B) on users or other units to estimate the causal effect of a change on pre-defined metrics.",
    depths: {
      0: md`
        A lemonade stand tries two signs. For each customer a coin flip decides which sign they see,
        and at the end of the week you compare sales. Because the coin decided, not the weather or
        the customer, a difference in sales can be credited to the sign.
      `,
      1: md`
        Typical pieces in an application: an assignment service or feature-flag SDK, exposure
        logging, a metrics pipeline, and an analysis notebook or job.

        How to recognise it in code:
        - deterministic bucketing like \`hash(experiment_id + user_id) % 100 < 50\`
        - names such as \`variant\`, \`treatment\`, \`control\`, \`experiment_id\`, \`exposure\`
        - analysis calls: \`ttest_ind\`, \`proportions_ztest\`, sample-ratio-mismatch (SRM) checks
      `,
      2: md`
        Illustrative example:

        ~~~python
        import hashlib
        from statsmodels.stats.proportion import proportions_ztest

        def assign(user_id: str, experiment: str, treatment_share: float = 0.5) -> str:
            h = int(hashlib.sha256(f"{experiment}:{user_id}".encode()).hexdigest(), 16)
            return "treatment" if (h % 10_000) / 10_000 < treatment_share else "control"

        # Analysis after the planned sample size is reached:
        conversions = [530, 480]          # treatment, control
        users = [10_000, 10_000]
        stat, p_value = proportions_ztest(count=conversions, nobs=users)
        lift = conversions[0] / users[0] - conversions[1] / users[1]   # 0.005 absolute
        ~~~

        Hashing makes assignment sticky (the same user always gets the same variant) without storing state.
      `,
      3: md`
        Pipeline: choose the **randomisation unit** (user, session, account) → assign
        deterministically → log **exposure** when the user actually encounters the change → compute
        per-unit metrics → estimate the difference with a confidence interval → check **guardrail**
        metrics and data quality.

        A **sample ratio mismatch** (e.g. 50/50 design but 52/48 observed with large n, detected via a
        chi-square test) signals broken assignment or logging, and invalidates the result until explained.
      `,
      4: md`
        Effect estimate: Δ̂ = Ȳ_T − Ȳ_C, unbiased for the average treatment effect under
        randomisation. Standard error: SE = √(s_T²/n_T + s_C²/n_C).

        Approximate sample size per group to detect an absolute effect δ with two-sided level α and
        power 1 − β:

        n ≈ 2 (z_(1−α/2) + z_(1−β))² σ² / δ²

        For α = 0.05 and power 0.8, (1.96 + 0.84)² ≈ 7.84, giving the familiar n ≈ 16 σ²/δ² per group.
        Prerequisites: hypothesis testing, p-values, confidence intervals.
      `,
      5: md`
        Expert considerations:
        - **Peeking** at results and stopping early inflates false positives unless a sequential design is used.
        - **Interference** (network effects, shared inventory or marketplaces) violates the no-interference
          assumption; use cluster or switchback designs.
        - **Unit mismatch**: randomising by user but analysing per page view understates variance; use
          per-user aggregation or the delta method for ratio metrics.
        - **Novelty and primacy effects** make short tests misleading for long-run impact.
        - **Heavy-tailed metrics** (revenue) need large samples, capping/winsorising, or variance
          reduction such as CUPED.
        - **Many metrics** require a primary metric chosen in advance and multiplicity control.
      `,
    },
    prerequisites: ['concept:hypothesis-testing', 'concept:p-values', 'concept:confidence-intervals'],
    related: ['concept:variance-reduction-cuped', 'concept:causal-inference', 'concept:descriptive-statistics'],
    alternatives: ['concept:causal-inference'],
    misconceptions: [
      "You can stop the test as soon as the result becomes significant.",
      "Tracking more metrics always gives more insight; without correction, it mostly adds false positives.",
      "Randomising each request is equivalent to randomising each user; users then see both variants and observations are correlated.",
    ],
    tradeoffs: [
      "Longer tests detect smaller effects and capture novelty decay but delay decisions and expose more users to worse variants.",
      "Larger treatment shares speed up learning but increase risk if the change is harmful.",
      "Simple difference-in-means analysis is transparent; variance reduction and sequential methods are more efficient but more complex.",
    ],
    failureModes: [
      "Sample ratio mismatch from buggy assignment, bot filtering or logging differences, biasing the comparison.",
      "Exposure logged for users who never saw the change, diluting the measured effect.",
      "Interference between treatment and control groups leading to biased effect estimates.",
    ],
    references: [
      { title: 'statsmodels documentation', url: 'https://www.statsmodels.org/stable/', kind: 'official' },
      { title: 'A/B testing (Wikipedia)', url: 'https://en.wikipedia.org/wiki/A/B_testing', kind: 'reference' },
    ],
    checks: [
      {
        id: 'check:ab-testing:1',
        prompt: 'An experiment designed as 50/50 shows 52% of users in treatment with millions of users. What should you do first?',
        options: [
          'Celebrate: more users liked the treatment',
          'Investigate a sample ratio mismatch: assignment or logging may be broken',
          'Ignore it; small imbalances never matter',
          'Rerun the t-test with a lower alpha',
        ],
        answerIndex: 1,
        explanation: 'With large n, a 52/48 split is extremely unlikely by chance; it indicates a data-quality problem that can bias results.',
        depth: 3,
      },
      {
        id: 'check:ab-testing:2',
        prompt: 'Why is checking results daily and stopping at the first p < 0.05 a problem?',
        options: [
          'It wastes computing resources',
          'It inflates the false-positive rate far above 5%',
          'It reduces the sample size needed',
          'It is fine as long as the effect is positive',
        ],
        answerIndex: 1,
        explanation: 'Each look is another chance for noise to cross the threshold; fixed horizons or sequential tests are needed.',
        depth: 5,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:variance-reduction-cuped',
    name: 'Variance reduction with CUPED',
    aliases: ['CUPED', 'Controlled-experiment Using Pre-Experiment Data', 'regression adjustment', 'ANCOVA adjustment', 'covariate adjustment'],
    category: 'statistics',
    summary:
      "CUPED reduces the variance of A/B-test estimates by adjusting each unit's outcome with a pre-experiment covariate that is correlated with the outcome, making tests more sensitive without adding bias.",
    depths: {
      0: md`
        To test whether new shoes make runners faster, comparing raw race times is noisy: some
        runners are simply fast. Comparing each runner's time with their own time from last month
        removes much of that noise. CUPED does the same for experiments: it uses what each user did
        *before* the experiment to explain away part of the natural variation.
      `,
      1: md`
        Typical role: an analysis step in an experimentation platform or notebook that computes a
        pre-period metric per unit (e.g. last month's spend) and adjusts the in-experiment metric
        before comparing groups.

        How to recognise it in code:
        - \`theta = cov(y, x) / var(x)\` and \`y_adj = y - theta * (x - x.mean())\`
        - names like \`cuped\`, \`pre_period\`, \`covariate\`, \`y_cv\`, \`adjusted_metric\`
        - or an equivalent regression \`y ~ treatment + x_pre\` (ANCOVA)
      `,
      2: md`
        Illustrative example:

        ~~~python
        import numpy as np

        def cuped_adjust(y: np.ndarray, x: np.ndarray) -> np.ndarray:
            """y: in-experiment metric, x: pre-experiment covariate (both arms pooled)."""
            theta = np.cov(y, x, ddof=1)[0, 1] / np.var(x, ddof=1)
            return y - theta * (x - x.mean())

        # y_all, x_all: arrays for all users; is_treat: boolean mask
        y_adj = cuped_adjust(y_all, x_all)
        effect = y_adj[is_treat].mean() - y_adj[~is_treat].mean()
        # Then compute the standard error / CI on y_adj exactly as for the raw metric.
        ~~~

        θ is estimated once on pooled data from both arms, and the covariate must be measured before
        exposure so the treatment cannot affect it.
      `,
      3: md`
        Mechanism: the adjusted metric subtracts the part of Y that is predictable from the
        pre-experiment covariate X. Because X is measured before assignment, its mean is the same in
        expectation in both arms, so the adjustment does not shift the expected difference — it only
        removes noise. This is equivalent to regression adjustment (ANCOVA) with X as a covariate.

        Practicalities: units without pre-period data (new users) need a fill value plus care (or a
        separate indicator); ratio metrics need the delta method; the analysis after adjustment is
        the usual difference in means with a confidence interval.
      `,
      4: md`
        Define Y_cv = Y − θ(X − E[X]). Then

        Var(Y_cv) = Var(Y) − 2θ·Cov(Y, X) + θ²·Var(X)

        which is minimised at **θ = Cov(Y, X) / Var(X)** (the OLS slope of Y on X), giving

        **Var(Y_cv) = Var(Y)·(1 − ρ²)**, where ρ = Corr(Y, X).

        Since E[X] is the same in both arms under randomisation, E[Ȳ_cv,T − Ȳ_cv,C] = E[Ȳ_T − Ȳ_C]:
        the estimator stays unbiased. Source (cited by title; no link included): Deng, Xu, Kohavi and
        Walker, "Improving the Sensitivity of Online Controlled Experiments by Utilizing Pre-Experiment
        Data" (WSDM 2013).

        Prerequisites: A/B testing, linear regression (the slope formula), descriptive statistics
        (covariance and correlation).
      `,
      5: md`
        Expert considerations:
        - **Gains depend on ρ²**: ρ = 0.5 removes 25% of the variance, ρ = 0.7 about 49%; weakly
          correlated covariates help little. Measure ρ on your own data rather than assuming a gain.
        - **Never use post-treatment covariates**: anything the treatment can influence biases the
          estimate.
        - **Consistent θ**: estimate θ with a pre-specified rule (standard practice: pooled across
          arms); choosing θ after looking at outcomes invalidates inference.
        - **Extensions**: multiple covariates (multivariate regression adjustment) or ML predictions
          as the covariate (often called CUPAC) can capture more variance.
        - **Not a fix for bias**: CUPED does not repair broken randomisation, SRM or interference.
      `,
    },
    prerequisites: ['concept:ab-testing', 'concept:linear-regression', 'concept:descriptive-statistics'],
    related: ['concept:causal-inference', 'concept:confidence-intervals', 'concept:hypothesis-testing'],
    alternatives: [],
    misconceptions: [
      "CUPED changes or biases the estimated treatment effect; with a pre-experiment covariate it leaves the expected effect unchanged and only reduces variance.",
      "Any correlated covariate works, including metrics measured during the experiment; post-treatment covariates introduce bias.",
      "CUPED always produces large gains; the variance reduction is ρ², which is small for weakly correlated covariates.",
    ],
    tradeoffs: [
      "Higher sensitivity (shorter tests or smaller detectable effects) in exchange for extra data requirements (pre-period metrics) and pipeline complexity.",
      "Longer pre-periods may raise correlation but exclude new users or add stale signal.",
      "Richer covariates (ML predictions) capture more variance but add modelling risk and reproducibility burden.",
    ],
    failureModes: [
      "Using a covariate measured after exposure, biasing the effect estimate.",
      "Mishandling users with no pre-period data, creating artificial differences between arms.",
      "Applying CUPED to ratio metrics without the delta method, producing wrong standard errors.",
    ],
    references: [
      { title: 'statsmodels documentation (regression adjustment / OLS)', url: 'https://www.statsmodels.org/stable/', kind: 'official' },
      { title: 'A/B testing (Wikipedia)', url: 'https://en.wikipedia.org/wiki/A/B_testing', kind: 'reference' },
    ],
    // The original CUPED paper (Deng et al., WSDM 2013) is cited by title in D4; no link is listed
    // because a stable official URL could not be verified offline (FR-11: do not invent links).
    checks: [
      {
        id: 'check:variance-reduction-cuped:1',
        prompt: 'In CUPED, what value of θ minimises the variance of Y − θ(X − E[X])?',
        options: ['Var(Y)/Var(X)', 'Cov(Y, X)/Var(X)', 'Corr(Y, X)', 'E[Y]/E[X]'],
        answerIndex: 1,
        explanation: 'Setting the derivative −2Cov(Y,X) + 2θVar(X) to zero gives θ = Cov(Y,X)/Var(X), the OLS slope.',
        depth: 2,
      },
      {
        id: 'check:variance-reduction-cuped:2',
        prompt: 'If the pre-experiment covariate has correlation ρ = 0.6 with the outcome, by how much does CUPED reduce the variance?',
        options: ['By 60%', 'By 36%', 'By 64%', 'By 40%'],
        answerIndex: 1,
        explanation: 'Var(Y_cv) = Var(Y)(1 − ρ²) = 0.64·Var(Y), a 36% reduction.',
        depth: 4,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:linear-regression',
    name: 'Linear regression',
    aliases: ['OLS', 'ordinary least squares', 'least squares', 'regression line', 'LinearRegression'],
    category: 'statistics',
    summary:
      "Modelling a numeric outcome as a weighted sum of input features plus an intercept, with weights usually chosen to minimise squared prediction error (ordinary least squares).",
    depths: {
      0: md`
        Plot house sizes against prices and draw the straight line that best runs through the
        cloud of points. With that line you can estimate the price of a house you have not seen.
        Linear regression finds that "best line" (or plane, with more inputs) automatically.
      `,
      1: md`
        Typical roles: a strong baseline model, forecasting and trend estimation, quantifying
        associations in reports, and regression adjustment in experiments (e.g. CUPED/ANCOVA).

        How to recognise it in code:
        - \`LinearRegression().fit(X, y)\`, \`coef_\`, \`intercept_\` (scikit-learn)
        - \`sm.OLS(y, X).fit()\`, \`smf.ols("y ~ x1 + x2", data=df).fit()\` (statsmodels)
        - \`np.linalg.lstsq\`, \`np.polyfit(x, y, 1)\`, \`Ridge\`/\`Lasso\` (regularised variants)
      `,
      2: md`
        Illustrative example:

        ~~~python
        import pandas as pd
        import statsmodels.formula.api as smf
        from sklearn.linear_model import LinearRegression

        df = pd.DataFrame({"size_m2": [50, 70, 80, 100, 120],
                           "price_k": [150, 200, 230, 280, 330]})

        model = LinearRegression().fit(df[["size_m2"]], df["price_k"])
        model.coef_, model.intercept_          # slope and intercept
        model.predict(pd.DataFrame({"size_m2": [90]}))

        fit = smf.ols("price_k ~ size_m2", data=df).fit()
        fit.summary()                           # coefficients, standard errors, R², p-values
        ~~~
      `,
      3: md`
        Ordinary least squares picks coefficients that minimise the sum of squared residuals.
        Libraries solve it with QR or SVD decompositions (stable) rather than inverting XᵀX; very
        large problems use iterative methods such as gradient descent. Diagnostics inspect residuals
        (patterns indicate missing non-linearity), leverage and influential points, and
        heteroscedasticity (non-constant residual variance).
      `,
      4: md`
        Model: y = Xβ + ε. OLS: β̂ = argmin_β ‖y − Xβ‖² = (XᵀX)⁻¹Xᵀy when XᵀX is invertible.

        - Simple regression slope: β̂₁ = Cov(x, y)/Var(x); intercept β̂₀ = ȳ − β̂₁x̄
        - R² = 1 − SS_res/SS_tot (fraction of variance explained in-sample)
        - Coefficient covariance (homoscedastic errors): σ̂²(XᵀX)⁻¹
        - Gauss–Markov: under linearity, E[ε | X] = 0, homoscedastic uncorrelated errors and no
          perfect multicollinearity, OLS is the best linear unbiased estimator

        Prerequisites: descriptive statistics (means, covariance), matrices (least squares).
      `,
      5: md`
        Expert considerations:
        - **Coefficients are not causal effects** unless the design identifies them (randomisation or
          credible adjustment for confounders).
        - **Multicollinearity** makes individual coefficients unstable even when predictions are fine.
        - **Heteroscedasticity** invalidates default standard errors; use robust (HC) errors.
        - **Extrapolation** beyond the range of training data is unreliable.
        - **Model fit**: R² always increases with more features; judge with held-out data or adjusted
          R². Regularisation (Ridge/Lasso) trades a little bias for lower variance.
      `,
    },
    prerequisites: ['concept:descriptive-statistics', 'concept:matrices'],
    related: ['concept:machine-learning-basics', 'concept:overfitting-and-regularization', 'concept:causal-inference', 'concept:variance-reduction-cuped'],
    alternatives: ['concept:machine-learning-basics'],
    misconceptions: [
      "Linear regression can only fit straight lines; it is linear in the parameters, so features like x² or log(x) allow curves.",
      "A high R² means the model is correct or causal.",
      "The size of a coefficient shows a feature's importance; it depends on the feature's units and scale.",
    ],
    tradeoffs: [
      "Highly interpretable and fast, but limited to relationships expressible as weighted sums of features.",
      "Adding features improves in-sample fit but can overfit and make coefficients unstable.",
      "Closed-form OLS is exact for moderate data; iterative solvers scale further but need tuning and convergence checks.",
    ],
    failureModes: [
      "Interpreting confounded coefficients as causal effects in business decisions.",
      "Leaking target information through features, giving unrealistically good fits.",
      "Unstable coefficients from highly correlated features flipping sign between data refreshes.",
    ],
    references: [
      { title: 'scikit-learn: Linear models', url: 'https://scikit-learn.org/stable/modules/linear_model.html', kind: 'official' },
      { title: 'statsmodels documentation', url: 'https://www.statsmodels.org/stable/', kind: 'official' },
      { title: 'Linear regression (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Linear_regression', kind: 'reference' },
    ],
    checks: [
      {
        id: 'check:linear-regression:1',
        prompt: 'Which code most directly indicates a linear regression model?',
        options: [
          'KMeans(n_clusters=3).fit(X)',
          'smf.ols("revenue ~ ad_spend + season", data=df).fit()',
          'df.groupby("region").size()',
          'np.random.shuffle(X)',
        ],
        answerIndex: 1,
        explanation: 'statsmodels OLS with a formula fits an ordinary least squares linear regression.',
        depth: 1,
      },
      {
        id: 'check:linear-regression:2',
        prompt: 'In simple linear regression, the OLS slope equals:',
        options: ['Corr(x, y)', 'Cov(x, y) / Var(x)', 'Var(y) / Var(x)', 'mean(y) / mean(x)'],
        answerIndex: 1,
        explanation: 'β̂₁ = Cov(x, y)/Var(x) — the same form as the CUPED θ.',
        depth: 4,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:causal-inference',
    name: 'Causal inference',
    aliases: ['causality', 'treatment effect', 'potential outcomes', 'confounding', 'difference-in-differences', 'propensity scores'],
    category: 'statistics',
    summary:
      "Methods and explicit assumptions for estimating what would happen if we intervened (the effect of a change), as opposed to merely describing associations in data.",
    depths: {
      0: md`
        Ice-cream sales and drownings rise together, but ice cream does not cause drowning — hot
        weather drives both. Causal inference asks "what would happen if we *changed* this?" and is
        careful to separate real effects from coincidences created by hidden common causes.
      `,
      1: md`
        Typical roles: experiment analysis, estimating the impact of a launch that was not
        randomised, uplift modelling, policy evaluation, and research code that reports "effects".

        How to recognise it in code:
        - names such as \`treatment\`, \`treated\`, \`propensity\`, \`ate\`, \`att\`, \`confounders\`
        - libraries: DoWhy, EconML, CausalML, \`linearmodels\` IV estimators
        - formulas like \`y ~ treated * post\` (difference-in-differences) or logistic models predicting
          treatment (propensity scores); explicit causal DAG definitions
      `,
      2: md`
        Illustrative example (difference-in-differences with statsmodels):

        ~~~python
        import statsmodels.formula.api as smf

        # df columns: outcome, treated (0/1 group), post (0/1 period), unit_id
        fit = smf.ols("outcome ~ treated * post", data=df).fit(
            cov_type="cluster", cov_kwds={"groups": df["unit_id"]})
        effect = fit.params["treated:post"]   # causal ONLY under the parallel-trends assumption
        ~~~

        The code is easy; the hard part is justifying the identifying assumption, which must be
        stated next to the estimate.
      `,
      3: md`
        Identification strategies, each with its own assumption:
        - **Randomisation** (A/B tests): assignment independent of potential outcomes by design
        - **Adjustment** for confounders (regression, matching, inverse-propensity weighting):
          all common causes are measured
        - **Difference-in-differences**: groups would have followed parallel trends without treatment
        - **Instrumental variables**: an instrument affects the outcome only through the treatment
        - **Regression discontinuity**: units just either side of a cutoff are comparable

        Causal DAGs make assumptions explicit and show which variables to adjust for (back-door
        criterion) and which not to (colliders, mediators).
      `,
      4: md`
        Potential outcomes: each unit has Y(1) and Y(0); only one is observed (the fundamental
        problem of causal inference). Average treatment effect: ATE = E[Y(1) − Y(0)].

        - Randomisation, T ⫫ (Y(1), Y(0)), gives ATE = E[Y | T=1] − E[Y | T=0]
        - Conditional ignorability (Y(1), Y(0)) ⫫ T | X plus positivity 0 < P(T=1 | X) < 1 gives
          ATE = E_X[ E[Y | T=1, X] − E[Y | T=0, X] ]
        - Inverse-propensity weighting with e(X) = P(T=1 | X):
          ATE = E[ T·Y/e(X) − (1 − T)·Y/(1 − e(X)) ]
        - No interference between units is also assumed (SUTVA)

        Prerequisites: probability basics (conditional expectation), linear regression (adjustment).
      `,
      5: md`
        Expert considerations:
        - **Unmeasured confounding** cannot be detected from the data alone; report sensitivity
          analyses showing how strong a hidden confounder would need to be.
        - **Bad controls**: adjusting for colliders or post-treatment mediators creates bias.
        - **Positivity violations** produce extreme weights and unstable estimates.
        - **Heterogeneity and external validity**: an average effect may not transfer to other
          populations or time periods.
        - **Honest labelling**: observational estimates should always be presented as conditional on
          their assumptions; prefer an experiment when one is feasible.
      `,
    },
    prerequisites: ['concept:probability-basics', 'concept:linear-regression'],
    related: ['concept:ab-testing', 'concept:variance-reduction-cuped', 'concept:hypothesis-testing'],
    alternatives: ['concept:ab-testing'],
    misconceptions: [
      "With enough data, correlation becomes causation; more data does not remove confounding.",
      "Controlling for more variables is always better; adjusting for colliders or mediators introduces bias.",
      "A model that predicts outcomes accurately has learned their causes.",
    ],
    tradeoffs: [
      "Randomised experiments give the most credible estimates but can be costly, slow or impossible.",
      "Observational methods use existing data cheaply but rely on untestable assumptions.",
      "Flexible ML-based estimators reduce modelling bias but can be harder to interpret and validate.",
    ],
    failureModes: [
      "Unmeasured confounders producing confidently wrong effect estimates.",
      "Conditioning on a post-treatment variable and masking or inventing an effect.",
      "Parallel-trends violations in difference-in-differences leading to spurious effects.",
    ],
    references: [
      { title: 'Causal inference (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Causal_inference', kind: 'reference' },
      { title: 'Rubin causal model (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Rubin_causal_model', kind: 'reference' },
      { title: 'statsmodels documentation', url: 'https://www.statsmodels.org/stable/', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:causal-inference:1',
        prompt: 'Ice-cream sales and sunburn cases rise together. What best explains the association?',
        options: [
          'Ice cream causes sunburn',
          'Sunburn causes ice-cream purchases',
          'A common cause (sunny, hot weather) drives both',
          'It must be a data error',
        ],
        answerIndex: 2,
        explanation: 'Hot, sunny weather is a confounder that increases both, creating correlation without a direct causal link.',
        depth: 0,
      },
      {
        id: 'check:causal-inference:2',
        prompt: 'Why can adjusting for a variable that is affected by the treatment (a post-treatment variable) be harmful?',
        options: [
          'It always reduces statistical power',
          'It can block part of the effect or open a collider path, biasing the estimate',
          'It makes the regression impossible to fit',
          'It is harmless if the sample is large',
        ],
        answerIndex: 1,
        explanation: 'Conditioning on mediators removes part of the effect, and conditioning on colliders creates spurious associations.',
        depth: 4,
      },
    ],
  }),
];
