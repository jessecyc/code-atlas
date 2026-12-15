/**
 * Curated concept cards: mathematics foundations (BRD FR-10 depth hierarchy, FR-11 concept library).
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

export const mathConcepts: Concept[] = [
  // ---------------------------------------------------------------------------
  card({
    id: 'concept:vectors',
    name: 'Vectors',
    aliases: ['vector', 'feature vector', 'array of numbers', '1-D tensor', 'embedding vector'],
    category: 'math',
    summary:
      "An ordered, fixed-length list of numbers that describes a point or direction in a multi-dimensional space and supports addition, scaling and length measurement.",
    depths: {
      0: md`
        Think of a recipe card that always lists the same ingredients in the same order:
        (2 cups flour, 1 cup sugar, 3 eggs). Two recipes can be compared position by position.
        A vector is exactly that: a fixed-order list of numbers describing something, so that
        "how similar are these two things?" becomes "how similar are these two lists?".
      `,
      1: md`
        In typical applications vectors show up as **feature vectors** fed to ML models, as
        **embeddings** (hundreds or thousands of floats per text chunk, image or user) used for
        semantic search, and as coordinates in graphics or geospatial code.

        How to recognise them in code:
        - \`number[]\`, \`Float32Array\`, \`List[float]\`, or a NumPy array with shape \`(d,)\`
        - columns or fields named \`embedding\`, \`vector\`, \`features\`; pgvector columns declared as \`vector(1536)\`
        - configuration such as \`dimension=768\` that must match the model producing the vectors
      `,
      2: md`
        Illustrative example:

        ~~~python
        import numpy as np

        a = np.array([1.0, 2.0, 3.0], dtype=np.float32)
        b = np.array([0.5, 0.0, 1.0], dtype=np.float32)

        a.shape            # (3,)  -> dimension d = 3
        a + b              # element-wise addition -> [1.5, 2.0, 4.0]
        2 * a              # scaling -> [2.0, 4.0, 6.0]
        np.linalg.norm(a)  # Euclidean length = sqrt(1 + 4 + 9) ~ 3.742
        a / np.linalg.norm(a)  # unit vector pointing the same way
        ~~~

        Practical points: keep the dtype consistent (\`float32\` halves memory compared with
        \`float64\`), check the dimension at the boundary where vectors are stored or compared, and
        never mix vectors produced by different models in the same comparison.
      `,
      3: md`
        In memory a dense vector is a contiguous array of fixed-size numbers, so storage is
        \`d × bytes-per-element\`: one million 768-dimensional float32 vectors occupy
        1,000,000 × 768 × 4 bytes ≈ 3.07 GB before any index overhead.

        Operations are element-wise loops that libraries run with SIMD instructions or BLAS
        kernels; batches of vectors are stacked as rows of a matrix so that one matrix operation
        processes many vectors at once. **Sparse** vectors (e.g. term-weight vectors in keyword
        search) store only non-zero (index, value) pairs instead.
      `,
      4: md`
        Formally a vector is an element of a vector space, most often v ∈ ℝ^d, written
        v = (v₁, …, v_d).

        - Addition: (u + v)_i = u_i + v_i; scalar multiplication: (c·v)_i = c·v_i
        - Euclidean (L2) norm: ‖v‖₂ = √(Σᵢ v_i²); L1 norm: ‖v‖₁ = Σᵢ |v_i|
        - Unit vector: v̂ = v / ‖v‖₂ (undefined for the zero vector)
        - Distance: ‖u − v‖₂

        Vectors are the base of the linear-algebra chain used in retrieval and ML:
        vectors → dot product → cosine similarity, and vectors → matrices.
        This card has no prerequisites inside the library; it is a starting point.
      `,
      5: md`
        Expert considerations:
        - **Curse of dimensionality**: in high dimensions, distances between random points
          concentrate, so "nearest" neighbours can be only slightly nearer than average; learned
          embeddings work because real data lies near lower-dimensional structure.
        - **Precision vs memory**: float16/bfloat16 or int8 quantisation cut storage 2-4× but add
          error; measure the effect on your own task rather than assuming it is negligible.
        - **Dense vs sparse**: dense vectors capture learned similarity; sparse vectors keep exact,
          interpretable term matches. Many systems use both.
        - **Versioning**: a vector is only meaningful relative to the model and preprocessing that
          produced it; store the model id alongside vectors.
      `,
    },
    prerequisites: [],
    related: ['concept:dot-product', 'concept:matrices', 'concept:embeddings', 'concept:cosine-similarity'],
    alternatives: [],
    misconceptions: [
      "A vector is only an arrow in 2-D or 3-D space; in software it can have any number of dimensions (hundreds or thousands for embeddings).",
      "The order of numbers does not matter; position i always means the same feature, so reordering creates a different vector.",
      "A programming 'vector' container (such as C++ std::vector) is the same thing as a mathematical vector; the container is just storage, the maths adds operations like norms and dot products.",
      "More dimensions always mean a better representation; extra dimensions cost memory and compute and can add noise.",
    ],
    tradeoffs: [
      "Higher dimension can capture more information but increases storage, memory bandwidth and search cost linearly.",
      "Lower precision (float16, int8) saves memory and speeds up search at the cost of small numeric errors.",
      "Dense vectors generalise to paraphrases; sparse vectors are interpretable and exact-match friendly but miss synonyms.",
    ],
    failureModes: [
      "Dimension mismatch between stored vectors and query vectors (e.g. after switching embedding model) causing errors or meaningless comparisons.",
      "NaN or infinite values silently propagating through computations and corrupting similarity scores.",
      "Mixing vectors from different models or preprocessing pipelines in one index.",
      "Unexpected dtype upcasting (float32 to float64) doubling memory use.",
    ],
    references: [
      { title: 'NumPy documentation', url: 'https://numpy.org/doc/stable/', kind: 'official' },
      { title: 'Euclidean vector (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Euclidean_vector', kind: 'reference' },
    ],
    checks: [
      {
        id: 'check:vectors:1',
        prompt: 'Which everyday description best matches a vector as used in software?',
        options: [
          'A fixed-order list of numbers where each position always means the same thing',
          'Any unordered collection of numbers',
          'A single number describing an object',
          'A picture of an arrow',
        ],
        answerIndex: 0,
        explanation:
          'A vector is an ordered list of numbers of fixed length; comparing two vectors compares the numbers position by position.',
        depth: 0,
      },
      {
        id: 'check:vectors:2',
        prompt: 'What is the Euclidean (L2) norm of the vector (3, 4)?',
        options: ['7', '5', '12', '25'],
        answerIndex: 1,
        explanation: '‖(3,4)‖₂ = √(3² + 4²) = √25 = 5.',
        depth: 4,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:dot-product',
    name: 'Dot product',
    aliases: ['inner product', 'scalar product', 'np.dot', 'IP metric'],
    category: 'math',
    summary:
      "Multiplying matching entries of two equal-length vectors and adding the results, giving a single number that grows when the vectors point the same way and are long.",
    depths: {
      0: md`
        At a market you buy 2 apples at 3 coins and 5 pears at 1 coin. Your bill is
        2×3 + 5×1 = 11. That "multiply matching items, then add up" calculation is a dot product:
        one list of quantities, one list of prices, one total.
      `,
      1: md`
        Typical roles: scoring how well a query embedding matches a document embedding
        ("inner product" similarity), computing linear model outputs (w·x + b), attention scores
        inside Transformers, and user·item scores in recommenders.

        How to recognise it in code:
        - \`np.dot(a, b)\`, \`a @ b\`, \`torch.matmul\`, \`(a * b).sum()\`
        - a loop such as \`sum += a[i] * b[i]\` or \`a.reduce((s, x, i) => s + x * b[i], 0)\`
        - vector index settings like FAISS \`IndexFlatIP\`, \`metric: "dot"\` or \`"ip"\`, or the pgvector
          operator \`<#>\` (which returns the *negative* inner product so that ascending order works)
      `,
      2: md`
        Illustrative example:

        ~~~python
        import numpy as np

        quantities = np.array([2, 5])
        prices = np.array([3, 1])
        np.dot(quantities, prices)   # 11
        quantities @ prices          # 11, same thing

        # Scoring one query against many document vectors at once:
        docs = np.random.rand(1000, 384).astype("float32")   # 1000 vectors, d = 384
        query = np.random.rand(384).astype("float32")
        scores = docs @ query          # shape (1000,), one dot product per document
        top5 = np.argsort(-scores)[:5]
        ~~~

        Both inputs must have the same length; the result is a single number (a scalar), not a vector.
      `,
      3: md`
        Computing a·b takes d multiplications and d − 1 additions, i.e. O(d). Scoring a query
        against N stored vectors is a matrix-vector product costing O(N·d), which BLAS libraries and
        GPUs execute very efficiently. Floating-point accumulation order slightly changes results,
        so two implementations can differ in the last digits.

        Dot-product ("maximum inner product") search is not a metric-space problem: the inner
        product does not satisfy the triangle inequality, so some nearest-neighbour index structures
        need a transformation or a dedicated inner-product mode.
      `,
      4: md`
        Definition for a, b ∈ ℝ^d:

        a·b = Σᵢ₌₁..d a_i b_i = ‖a‖ ‖b‖ cos θ

        where θ is the angle between the vectors. Properties: commutative (a·b = b·a), distributive
        over addition, a·a = ‖a‖², and a·b = 0 exactly when the vectors are orthogonal (for non-zero
        vectors). For unit vectors the dot product equals the cosine similarity, and
        ‖a − b‖² = 2 − 2(a·b), so ranking by dot product, cosine or L2 distance gives the same order.

        Prerequisite: vectors. Next: cosine similarity, matrices (matrix multiplication is many dot
        products).
      `,
      5: md`
        Expert considerations:
        - **Magnitude bias**: unnormalised dot products reward long vectors; in recommenders vector
          length often correlates with popularity, which may or may not be desired.
        - **Ranking equivalence**: for a fixed query, ranking documents by dot product equals ranking
          by cosine only when all document vectors have the same norm (e.g. all unit-normalised).
        - **Use the metric the model was trained with**: some embedding models are trained for
          dot product, others for cosine; using the other metric can silently reduce quality.
        - **Numerics**: low-precision (float16) accumulation over large d can overflow or lose
          precision; libraries usually accumulate in higher precision.
      `,
    },
    prerequisites: ['concept:vectors'],
    related: ['concept:cosine-similarity', 'concept:matrices', 'concept:vector-search', 'concept:linear-regression'],
    alternatives: ['concept:cosine-similarity'],
    misconceptions: [
      "The dot product returns a vector; it returns a single number. Element-wise multiplication (a * b in NumPy) returns a vector.",
      "A larger dot product always means 'more similar meaning'; it also grows with vector length, not only direction.",
      "Dot product and cosine similarity are always interchangeable; they are equal only for unit-length vectors.",
    ],
    tradeoffs: [
      "Raw dot product keeps magnitude information (useful when length encodes confidence or popularity) but mixes it with direction.",
      "Normalising vectors makes scores comparable and bounded but discards magnitude information.",
      "Inner-product search is cheap to compute but some ANN structures handle it less naturally than L2 distance.",
    ],
    failureModes: [
      "Comparing vectors of different lengths (dimension mismatch) raising errors or, with broadcasting, producing wrong shapes.",
      "Using dot product with an embedding model trained for cosine similarity and getting popularity- or length-biased results.",
      "Writing a * b (element-wise) when a @ b (dot product) was intended.",
    ],
    references: [
      { title: 'numpy.dot (NumPy reference)', url: 'https://numpy.org/doc/stable/reference/generated/numpy.dot.html', kind: 'official' },
      { title: 'Dot product (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Dot_product', kind: 'reference' },
    ],
    checks: [
      {
        id: 'check:dot-product:1',
        prompt: 'What is the dot product of (1, 2, 3) and (4, 5, 6)?',
        options: ['(4, 10, 18)', '21', '32', '15'],
        answerIndex: 2,
        explanation: '1×4 + 2×5 + 3×6 = 4 + 10 + 18 = 32. The result is a single number, not a vector.',
        depth: 2,
      },
      {
        id: 'check:dot-product:2',
        prompt: 'For a fixed query, when does ranking documents by dot product give the same order as ranking by cosine similarity?',
        options: [
          'Always',
          'When all document vectors have the same norm, e.g. they are unit-normalised',
          'Only when the vectors have fewer than 100 dimensions',
          'Never',
        ],
        answerIndex: 1,
        explanation:
          'cos(q,d) = (q·d)/(‖q‖‖d‖). ‖q‖ is constant for one query, so the orders match exactly when every ‖d‖ is the same.',
        depth: 5,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:cosine-similarity',
    name: 'Cosine similarity',
    aliases: ['cosine distance', 'angular similarity', 'cos_sim', 'normalized dot product'],
    category: 'math',
    summary:
      "A similarity score between two vectors based only on the angle between them: their dot product divided by the product of their lengths, ranging from −1 to 1.",
    depths: {
      0: md`
        Two people point at something across a room. If they point in the same direction they
        "agree", no matter how long their arms are. Cosine similarity measures exactly that: whether
        two lists of numbers point the same way, ignoring how big they are.
      `,
      1: md`
        Typical roles: comparing a query embedding with document embeddings in semantic search and
        RAG, finding near-duplicate texts, and similarity-based recommendations.

        How to recognise it in code:
        - \`cosine_similarity(...)\` from \`sklearn.metrics.pairwise\`, \`util.cos_sim\` from sentence-transformers
        - an explicit formula \`dot(a, b) / (norm(a) * norm(b))\`
        - vector store settings such as \`metric="cosine"\`, \`distance: Cosine\`, \`space="cosine"\`, or the
          pgvector operator \`<=>\` (cosine *distance* = 1 − cosine similarity)
        - thresholds like \`if score > 0.8\` used to decide "similar enough"
      `,
      2: md`
        Illustrative example:

        ~~~python
        import numpy as np

        def cosine(a: np.ndarray, b: np.ndarray, eps: float = 1e-12) -> float:
            denom = np.linalg.norm(a) * np.linalg.norm(b)
            return float(a @ b / max(denom, eps))   # guard against zero vectors

        cosine(np.array([1.0, 1.0]), np.array([2.0, 2.0]))    # 1.0  (same direction)
        cosine(np.array([1.0, 0.0]), np.array([0.0, 3.0]))    # 0.0  (orthogonal)
        cosine(np.array([1.0, 0.0]), np.array([-1.0, 0.0]))   # -1.0 (opposite)
        ~~~

        Common optimisation: normalise every stored vector to unit length once at indexing time;
        then cosine similarity is just a dot product at query time.
      `,
      3: md`
        Mechanism: compute the dot product and the two Euclidean norms, then divide. Systems that
        search many vectors pre-normalise them, so each comparison costs one dot product (O(d)).
        Vector databases often report a *distance* rather than a similarity, typically
        1 − cos(a, b), so smaller is better — check which one a library returns before writing a
        threshold.
      `,
      4: md`
        cos(a, b) = (a·b) / (‖a‖ ‖b‖) ∈ [−1, 1], undefined when either vector is zero.

        For unit vectors â, b̂: ‖â − b̂‖² = 2 − 2·cos(a, b), so nearest neighbours by L2 distance
        and by cosine similarity coincide after normalisation. "Cosine distance" 1 − cos is *not* a
        true metric (it can violate the triangle inequality); the angular distance arccos(cos)/π is.
        For vectors with non-negative entries (e.g. TF-IDF weights) the range is [0, 1].

        Prerequisites: dot product, vectors.
      `,
      5: md`
        Expert considerations:
        - **Thresholds are model-specific**: many embedding models produce vectors concentrated in a
          narrow cone, so unrelated texts can still score fairly high; a threshold tuned for one
          model or domain does not transfer. Calibrate on labelled pairs.
        - **Magnitude is discarded**: if vector length carries signal (confidence, popularity), cosine
          throws it away; dot product keeps it.
        - **Ranking vs absolute meaning**: cosine is reliable for ordering candidates for one query, less
          so as an absolute "relevance" score across queries.
        - **Numerics**: guard zero vectors and use an epsilon; normalisation must use the same
          precision at index and query time.
      `,
    },
    prerequisites: ['concept:dot-product', 'concept:vectors'],
    related: ['concept:embeddings', 'concept:vector-search', 'concept:approximate-nearest-neighbor'],
    alternatives: ['concept:dot-product'],
    misconceptions: [
      "A cosine score of 0.8 means '80% related'; it is a geometric quantity, not a probability or percentage.",
      "A score of 0 means 'opposite'; 0 means orthogonal (unrelated direction), −1 means opposite.",
      "A fixed threshold such as 0.75 works for every embedding model; score distributions differ between models and domains.",
      "Cosine distance (1 − cosine) is a proper metric; it can violate the triangle inequality.",
    ],
    tradeoffs: [
      "Ignoring magnitude makes scores comparable across long and short inputs but loses any signal stored in vector length.",
      "Pre-normalising vectors saves query-time work but requires every write path to normalise consistently.",
      "Cosine is simple and robust for ranking, but absolute score thresholds need per-model calibration.",
    ],
    failureModes: [
      "Division by zero (NaN scores) for empty or all-zero vectors.",
      "Confusing similarity with distance (higher-is-better vs lower-is-better) and inverting result order or thresholds.",
      "Reusing a similarity threshold after switching embedding models, causing far too many or too few matches.",
    ],
    references: [
      { title: 'Cosine similarity (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Cosine_similarity', kind: 'reference' },
      { title: 'scikit-learn user guide', url: 'https://scikit-learn.org/stable/', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:cosine-similarity:1',
        prompt: 'What does cosine similarity ignore when comparing two vectors?',
        options: ['Their direction', 'Their length (magnitude)', 'Their number of dimensions', 'The order of their entries'],
        answerIndex: 1,
        explanation: 'Dividing by both norms removes length; only the angle (direction) between the vectors matters.',
        depth: 0,
      },
      {
        id: 'check:cosine-similarity:2',
        prompt: 'For unit vectors a and b, the squared Euclidean distance ‖a − b‖² equals:',
        options: ['1 − cos(a, b)', '2 − 2·cos(a, b)', 'cos(a, b)²', '2·cos(a, b)'],
        answerIndex: 1,
        explanation:
          '‖a − b‖² = ‖a‖² + ‖b‖² − 2a·b = 1 + 1 − 2cos(a, b). This is why L2 and cosine rankings agree after normalisation.',
        depth: 4,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:matrices',
    name: 'Matrices',
    aliases: ['matrix', 'matrix multiplication', 'linear algebra', '2-D array', 'tensor (2-D)'],
    category: 'math',
    summary:
      "Rectangular grids of numbers that store many vectors at once (one per row) or represent linear transformations; multiplying matrices applies many dot products in one operation.",
    depths: {
      0: md`
        A matrix is like a spreadsheet of numbers: each row is one item (a house, a sentence, a
        user) and each column is one property. "Multiplying by a matrix" means applying the same
        recipe to every row at once — for example turning every row of ingredient amounts into a
        row of nutrition totals.
      `,
      1: md`
        Typical roles: a dataset (rows = samples, columns = features), an embedding table
        (one row per token, item or document), neural-network weight matrices, and score matrices
        (queries × documents). Graphs can also be stored as adjacency matrices.

        How to recognise them in code:
        - 2-D NumPy/PyTorch arrays with shapes like \`(n, d)\`; \`X @ W\`, \`np.matmul\`, \`torch.nn.Linear\`
        - transposes \`X.T\`, solvers \`np.linalg.solve\`, \`np.linalg.lstsq\`, decompositions \`np.linalg.svd\`
        - \`df.to_numpy()\` turning a DataFrame into a matrix; \`scipy.sparse\` for mostly-zero matrices
      `,
      2: md`
        Illustrative example:

        ~~~python
        import numpy as np

        X = np.array([[1.0, 2.0],
                      [3.0, 4.0],
                      [5.0, 6.0]])        # shape (3, 2): 3 rows, 2 features
        W = np.ones((2, 4))               # shape (2, 4)
        Y = X @ W                         # shape (3, 4): inner dimensions (2) must match

        X * X                             # element-wise product, NOT matrix multiplication
        X.T                               # transpose, shape (2, 3)

        # Solve A x = b without forming an inverse (numerically safer):
        A = np.array([[3.0, 1.0], [1.0, 2.0]])
        b = np.array([9.0, 8.0])
        x = np.linalg.solve(A, b)         # array([2., 3.])
        ~~~
      `,
      3: md`
        Matrix multiplication C = A·B, with A of shape (n × m) and B of shape (m × p), computes each
        entry C_ij as the dot product of row i of A with column j of B: n·m·p multiply-adds in the
        straightforward algorithm. Libraries (BLAS, cuBLAS) use cache blocking, vector instructions
        and parallelism to make this fast. Memory layout matters: NumPy defaults to row-major order,
        and operations along contiguous memory are faster. Broadcasting rules let a vector be
        combined with each row of a matrix without copying.
      `,
      4: md`
        A ∈ ℝ^(m×n) represents a linear map ℝⁿ → ℝᵐ. Key facts:

        - (AB)_ij = Σₖ A_ik B_kj; in general AB ≠ BA
        - (AB)ᵀ = BᵀAᵀ; identity I satisfies AI = IA = A
        - A square matrix is invertible iff its determinant is non-zero (full rank)
        - Rank = dimension of the column space; solving Ax = b has a unique solution iff A is
          square and full rank
        - Singular value decomposition: A = UΣVᵀ underlies least squares, low-rank approximation and PCA
        - Least squares (used by linear regression): β̂ = argmin ‖y − Xβ‖², with normal equations
          XᵀXβ̂ = Xᵀy

        Prerequisites: vectors, dot product.
      `,
      5: md`
        Expert considerations:
        - **Never invert explicitly** to solve systems; use \`solve\`/\`lstsq\` (QR/SVD based) for
          numerical stability, especially when the matrix is ill-conditioned.
        - **Memory scales quadratically** for all-pairs matrices: a dense similarity matrix for one
          million items would have 10¹² entries, which is why retrieval uses indexes instead.
        - **Sparse formats** (CSR/CSC) save memory and time when most entries are zero, but dense
          operations on them can silently densify.
        - **Broadcasting bugs**: a shape like (n,) vs (n, 1) can produce an (n, n) result instead of an
          error; assert shapes at module boundaries.
      `,
    },
    prerequisites: ['concept:vectors', 'concept:dot-product'],
    related: ['concept:linear-regression', 'concept:embeddings', 'concept:two-tower-retrieval', 'concept:graphs-and-graph-theory'],
    alternatives: [],
    misconceptions: [
      "Matrix multiplication multiplies matching entries; that is the element-wise (Hadamard) product. In NumPy, * is element-wise and @ is matrix multiplication.",
      "AB equals BA; matrix multiplication is generally not commutative and the shapes may not even allow both orders.",
      "Computing the inverse is the best way to solve Ax = b; dedicated solvers are faster and more accurate.",
    ],
    tradeoffs: [
      "Dense matrices are simple and fast on hardware but waste memory when most entries are zero; sparse formats invert that trade-off.",
      "float32 halves memory and is faster on GPUs; float64 gives more precision for ill-conditioned problems.",
      "Batching many vectors into one matrix operation improves throughput but increases peak memory and latency per batch.",
    ],
    failureModes: [
      "Shape mismatches or unintended broadcasting producing wrong-sized results without an error.",
      "Numerically unstable solutions from inverting nearly singular matrices.",
      "Out-of-memory errors from materialising all-pairs (n × n) matrices.",
    ],
    references: [
      { title: 'NumPy linear algebra (numpy.linalg)', url: 'https://numpy.org/doc/stable/reference/routines.linalg.html', kind: 'official' },
      { title: 'Matrix (mathematics) (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Matrix_(mathematics)', kind: 'reference' },
    ],
    checks: [
      {
        id: 'check:matrices:1',
        prompt: 'In NumPy, X has shape (3, 2) and W has shape (2, 4). What is the shape of X @ W?',
        options: ['(2, 2)', '(3, 4)', '(4, 3)', 'It raises an error'],
        answerIndex: 1,
        explanation: 'The inner dimensions (2 and 2) match and disappear; the result has the outer dimensions (3, 4).',
        depth: 2,
      },
      {
        id: 'check:matrices:2',
        prompt: 'Why do numerical libraries recommend np.linalg.solve(A, b) over np.linalg.inv(A) @ b?',
        options: [
          'inv only works on integer matrices',
          'solve is more numerically stable and cheaper than forming the inverse explicitly',
          'solve gives an approximate answer while inv is exact',
          'There is no difference',
        ],
        answerIndex: 1,
        explanation: 'Factorisation-based solvers avoid amplifying rounding errors and do less work than computing a full inverse.',
        depth: 5,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:graphs-and-graph-theory',
    name: 'Graphs and graph theory',
    aliases: ['graph', 'DAG', 'directed acyclic graph', 'nodes and edges', 'network', 'adjacency list', 'topological sort'],
    category: 'math',
    summary:
      "Mathematical structures of nodes (vertices) connected by edges, used to model relationships such as dependencies, workflows, networks and navigation paths.",
    depths: {
      0: md`
        A subway map is a graph: stations are the dots (nodes) and the lines between them are the
        connections (edges). Questions like "how do I get from A to B?" or "which station connects
        the most lines?" are graph questions.
      `,
      1: md`
        Graphs appear throughout software: import/dependency graphs, workflow DAGs (Airflow tasks),
        agent state graphs (LangGraph), data-lineage graphs, social networks, navigable proximity
        graphs inside vector indexes (HNSW), and architecture maps like the one CodeAtlas draws.

        How to recognise them in code:
        - adjacency lists such as \`Map<string, string[]>\` or \`dict[str, list[str]]\`; \`nodes\`/\`edges\` arrays
        - \`networkx.DiGraph()\`, \`add_edge\`, \`topological_sort\`, \`shortest_path\`
        - traversal code with a \`visited\` set and a queue (BFS) or stack/recursion (DFS)
        - dependency operators such as Airflow's \`extract >> transform\`
      `,
      2: md`
        Illustrative example:

        ~~~python
        import networkx as nx

        g = nx.DiGraph()
        g.add_edges_from([("extract", "transform"), ("transform", "load"), ("extract", "audit")])

        list(nx.topological_sort(g))        # e.g. ['extract', 'transform', 'audit', 'load']
        nx.is_directed_acyclic_graph(g)     # True
        nx.shortest_path(g, "extract", "load")   # ['extract', 'transform', 'load']
        list(nx.ancestors(g, "load"))       # everything upstream of 'load'
        ~~~
      `,
      3: md`
        Representations: an **adjacency list** stores each node's neighbours (memory O(V + E), good
        for sparse graphs); an **adjacency matrix** stores a V × V grid (O(V²), fast edge lookup).

        Core algorithms:
        - **Breadth-first search** finds shortest paths in unweighted graphs
        - **Depth-first search** detects cycles and underlies topological sorting
        - **Topological sort** (e.g. Kahn's algorithm: repeatedly remove nodes with no incoming
          edges) orders a DAG so every edge points forward — the execution order for dependencies
        - **Dijkstra's algorithm** finds shortest paths with non-negative edge weights
      `,
      4: md`
        A graph is G = (V, E). In a directed graph E ⊆ V × V; in an undirected graph edges are
        unordered pairs.

        - A path is a sequence of edges; a cycle is a path that returns to its start
        - A DAG (directed acyclic graph) has a topological ordering iff it has no directed cycle
        - A tree is a connected acyclic undirected graph with |V| − 1 edges
        - BFS and DFS run in O(|V| + |E|); Dijkstra with a binary heap runs in O((|V| + |E|) log |V|)
        - Reachability (ancestors/descendants) is the transitive closure of the edge relation

        This card is a foundation; related programming fundamentals are data structures and
        algorithmic complexity.
      `,
      5: md`
        Expert considerations:
        - **Representation choice** drives performance: adjacency lists for sparse graphs, matrices
          or compressed formats for dense or linear-algebra-heavy workloads.
        - **Cycles** must be handled explicitly: recursion over a cyclic graph without a visited set
          never terminates; dependency tools should report cycles rather than loop.
        - **Scale**: billions of edges need partitioning, and many graph queries become expensive;
          relational databases with recursive CTEs suffice for many hierarchies before a graph
          database is warranted.
        - **Readability**: large graphs become "hairballs"; layered layouts for DAGs and progressive
          disclosure (collapse/expand) keep visualisations useful.
      `,
    },
    prerequisites: [],
    related: [
      'concept:data-structures',
      'concept:algorithmic-complexity',
      'concept:workflow-orchestration',
      'concept:agent-orchestration-graphs',
      'concept:data-lineage',
      'concept:approximate-nearest-neighbor',
    ],
    alternatives: [],
    misconceptions: [
      "A 'graph' in graph theory is a chart or plot; it is a structure of nodes and edges.",
      "Every graph is a tree; graphs may have cycles and nodes with many parents.",
      "In a DAG a node can have only one parent; DAGs allow multiple parents as long as there are no directed cycles.",
    ],
    tradeoffs: [
      "Adjacency lists are memory-efficient for sparse graphs; adjacency matrices give O(1) edge checks but cost O(V²) memory.",
      "Specialised graph databases make traversals expressive but add operational complexity compared with relational tables.",
      "Precomputing transitive closures speeds up reachability queries but is expensive to maintain as graphs change.",
    ],
    failureModes: [
      "Infinite recursion or loops when traversing a graph that unexpectedly contains a cycle.",
      "Stack overflow from deep recursive DFS on large graphs; iterative traversal avoids it.",
      "Silent dependency cycles that make a topological order impossible, blocking pipeline or build execution.",
    ],
    references: [
      { title: 'NetworkX documentation', url: 'https://networkx.org/documentation/stable/', kind: 'official' },
      { title: 'Graph theory (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Graph_theory', kind: 'reference' },
    ],
    checks: [
      {
        id: 'check:graphs-and-graph-theory:1',
        prompt: 'In a graph of task dependencies, what do the edges usually represent?',
        options: [
          'The tasks themselves',
          'A "must run before" relationship between two tasks',
          'How long each task takes',
          'The number of retries allowed',
        ],
        answerIndex: 1,
        explanation: 'Nodes are tasks; a directed edge A → B records that A must finish before B can start.',
        depth: 1,
      },
      {
        id: 'check:graphs-and-graph-theory:2',
        prompt: 'Which algorithm produces a valid execution order for a set of tasks with dependencies, and fails if there is a cycle?',
        options: ['Binary search', 'Topological sort', 'Dijkstra’s algorithm', 'Quicksort'],
        answerIndex: 1,
        explanation: 'A topological sort orders a DAG so that every edge points forward; it exists only if the graph is acyclic.',
        depth: 3,
      },
    ],
  }),
];
