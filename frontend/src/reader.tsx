import { useParams } from "react-router-dom";

// Placeholder reader view — the actual reading experience is not
// implemented yet; the route only needs to exist for navigation.
export default function Reader() {
  const { id } = useParams<{ id: string }>();

  return (
    <main className="mx-auto max-w-3xl px-8 py-16">
      <p className="text-sm text-muted">
        Reader is not implemented yet.{id ? ` (article ${id})` : ""}
      </p>
    </main>
  );
}
