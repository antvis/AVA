"""Optional CPU reranking for English passages using a pinned MiniLM export."""

import hashlib
import math


MODEL_HASHES = {
    "tokenizer.json": "d241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66",
    "model_quint8_avx2.onnx": "c80a8b34256ea453093d612e3ac48d3d965a0c0a48c7906709af8b8e28461bf9",
}
POOL_SIZE = 32


class EvidenceReranker:
    def __init__(self, model_dir):
        for name, expected in MODEL_HASHES.items():
            path = model_dir / name
            if not path.is_file():
                raise ValueError(f"Missing reranker file: {path}. See evidence/README.md.")
            with path.open("rb") as stream:
                if hashlib.file_digest(stream, "sha256").hexdigest() != expected:
                    raise ValueError(f"Reranker file differs from the pinned release: {path}")
        try:
            import numpy
            import onnxruntime
            from tokenizers import Tokenizer
        except ImportError as error:
            raise ValueError("Install the CPU reranker dependencies from evidence/requirements-rerank.txt") from error

        self.numpy = numpy
        self.tokenizer = Tokenizer.from_file(str(model_dir / "tokenizer.json"))
        self.tokenizer.enable_truncation(max_length=256)
        self.tokenizer.enable_padding(pad_id=self.tokenizer.token_to_id("[PAD]"), pad_token="[PAD]")
        options = onnxruntime.SessionOptions()
        options.intra_op_num_threads = 6
        options.inter_op_num_threads = 1
        self.session = onnxruntime.InferenceSession(
            str(model_dir / "model_quint8_avx2.onnx"), sess_options=options, providers=["CPUExecutionProvider"],
        )
        fields = {"input_ids": "ids", "attention_mask": "attention_mask", "token_type_ids": "type_ids"}
        self.input_fields = {item.name: fields[item.name] for item in self.session.get_inputs()}

    def logits(self, claim, texts):
        order = sorted(range(len(texts)), key=lambda index: len(texts[index]))
        logits = [0.0] * len(texts)
        for start in range(0, len(order), 24):
            batch = order[start:start + 24]
            encodings_in_batch = self.tokenizer.encode_batch([(claim, texts[index]) for index in batch])
            inputs = {
                name: self.numpy.asarray([getattr(value, field) for value in encodings_in_batch],
                                         dtype=self.numpy.int64)
                for name, field in self.input_fields.items()
            }
            for index, logit in zip(batch, self.session.run(None, inputs)[0].reshape(-1), strict=True):
                logits[index] = float(logit)
        return logits

    def apply(self, claim, texts, rows, known_paper):
        if not rows:
            return
        peak_bm25 = max(row["bm25"] for row in rows) or 1
        peak_chars = max(row["char_similarity"] for row in rows) or 1
        lexical = [(row["bm25"] / peak_bm25 + 0.25 * row["char_similarity"] / peak_chars) / 1.25
                   for row in rows]
        pool = sorted(range(len(rows)), key=lambda index: (
            -rows[index]["estimate_priority"], -lexical[index], index,
        ))[:POOL_SIZE]
        cutoff, model_weight = (-12, 0.7) if known_paper else (-6, 0.5)
        for index, logit in zip(pool, self.logits(claim, [texts[index] for index in pool]), strict=True):
            if rows[index]["matched_words"] >= 2 or logit >= cutoff:
                # The score orders prompts; it is not a probability of support.
                relevance = 1 / (1 + math.exp(-max(-30, min(30, logit)) / 2))
                rows[index]["reranker_score"] = (1 - model_weight) * lexical[index] + model_weight * relevance
