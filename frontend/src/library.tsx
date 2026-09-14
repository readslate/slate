import { LibraryItem } from "@/components/library-item";
import { Separator } from "@/components/separator";

function Library() {
  const toggleItem = (id: string) => {};
  return (
    <main className="max-w-3xl mx-auto px-8 py-16 space-y-10">
      <div>
        <h1 className="font-serif text-3xl">Library</h1>
        <p className="font-sans text-muted">
          Your saved articles, all in one place.
        </p>
      </div>

      <div>
        <LibraryItem
          title="The Design of a Distributed System"
          description="Building reliable, scalable, and maintainable systems requires more than just writing code. This post explores the core design principles..."
          tags={["distributed systems", "architecture", "backend"]}
          author="Alex Xu"
          source="Uber Engineering"
          date="Sep 14, 2025"
          readTime="12 min"
          selected
          onSelect={() => toggleItem("lkjk")}
        />
        <Separator />
        <LibraryItem
          title="How PlanetScale Build a Branching Model For MySQL"
          description="Building reliable, scalable, and maintainable systems requires more than just writing code. This post explores the core design principles..."
          tags={["database", "mysql", "devops"]}
          author="Alex Xu"
          source="Uber Engineering"
          date="Sep 14, 2025"
          readTime="12 min"
          selected
          onSelect={() => toggleItem("lkjk")}
        />
        <Separator />
        <LibraryItem
          title="The Design of a Distributed System"
          description="Building reliable, scalable, and maintainable systems requires more than just writing code. This post explores the core design principles..."
          tags={["distributed systems", "architecture", "backend"]}
          author="Alex Xu"
          source="Uber Engineering"
          date="Sep 14, 2025"
          readTime="12 min"
          selected
          onSelect={() => toggleItem("lkjk")}
        />
        <Separator />
        <LibraryItem
          title="The Design of a Distributed System"
          description="Building reliable, scalable, and maintainable systems requires more than just writing code. This post explores the core design principles..."
          tags={["distributed systems", "architecture", "backend"]}
          author="Alex Xu"
          source="Uber Engineering"
          date="Sep 14, 2025"
          readTime="12 min"
          selected
          onSelect={() => toggleItem("lkjk")}
        />
      </div>
    </main>
  );
}

export default Library;
