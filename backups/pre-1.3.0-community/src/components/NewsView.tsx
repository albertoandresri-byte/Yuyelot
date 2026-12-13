import { useState } from 'react';
import { Plus } from 'lucide-react';
import type { ColonyNewsPost } from '../data/colonyNews';

interface NewsViewProps {
  posts: ColonyNewsPost[];
  selectedPostId: string;
  onSelectPost: (id: string) => void;
  onPublishPost: (post: ColonyNewsPost) => void;
}

export function NewsView({
  posts,
  selectedPostId,
  onSelectPost,
  onPublishPost,
}: NewsViewProps) {
  const [composerOpen, setComposerOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('Actualización');
  const [bodyText, setBodyText] = useState('');

  const activePost = posts.find((p) => p.id === selectedPostId) ?? posts[0];

  const handlePublish = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !bodyText.trim()) return;

    const now = new Date();
    const months = [
      'ENE',
      'FEB',
      'MAR',
      'ABR',
      'MAY',
      'JUN',
      'JUL',
      'AGO',
      'SEP',
      'OCT',
      'NOV',
      'DIC',
    ];
    const dateLabel = `${String(now.getDate()).padStart(2, '0')} ${months[now.getMonth()]}`;
    const paragraphs = bodyText
      .split(/\n+/)
      .map((p) => p.trim())
      .filter(Boolean);

    const newPost: ColonyNewsPost = {
      id: `news-${Date.now()}`,
      dateLabel,
      category: category.trim() || 'Actualización',
      title: title.trim(),
      summary: paragraphs[0]?.slice(0, 140) ?? title.trim(),
      body: paragraphs,
    };

    onPublishPost(newPost);
    onSelectPost(newPost.id);
    setTitle('');
    setBodyText('');
    setComposerOpen(false);
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pt-1">
        <div className="space-y-2">
          <div className="flex items-center gap-3 text-[11px] font-medium tracking-[0.18em] text-[#C8B899]">
            <span className="h-px w-6 bg-[#E5C57F]/60" aria-hidden="true" />
            <span>Diario de la colonia</span>
          </div>
          <h1 className="font-editorial text-3xl sm:text-4xl font-semibold text-[#FAF6EE]">
            Noticias del <span className="italic font-medium text-[#E5C57F]">reino</span>
          </h1>
        </div>

        <button
          type="button"
          onClick={() => setComposerOpen((v) => !v)}
          className="inline-flex items-center gap-2 rounded-xl border border-[#E5C57F]/30 bg-[#1B1528] hover:bg-[#251D37] px-4 py-2.5 text-xs font-medium text-[#E5C57F] transition-colors cursor-pointer whitespace-nowrap self-start sm:self-auto"
        >
          <Plus className="h-4 w-4" />
          <span>{composerOpen ? 'Cerrar editor' : 'Publicar anuncio'}</span>
        </button>
      </header>

      {composerOpen && (
        <form
          onSubmit={handlePublish}
          className="rounded-2xl border border-[#E5C57F]/20 bg-[#161121] p-6 space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <label className="sm:col-span-2 space-y-1.5">
              <span className="text-xs text-[#A699BC]">Título del anuncio</span>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Ej. Nuevo evento comercial en el Valle de Yuyelight"
                className="w-full rounded-xl border border-white/10 bg-[#0F0C16] px-3.5 py-2.5 text-sm text-[#FAF6EE] placeholder-[#6E6382] focus:border-[#E5C57F] focus:outline-none"
              />
            </label>
            <label className="space-y-1.5">
              <span className="text-xs text-[#A699BC]">Categoría</span>
              <input
                type="text"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full rounded-xl border border-white/10 bg-[#0F0C16] px-3.5 py-2.5 text-sm text-[#FAF6EE] focus:border-[#E5C57F] focus:outline-none"
              />
            </label>
          </div>
          <label className="block space-y-1.5">
            <span className="text-xs text-[#A699BC]">Contenido (separa párrafos con Enter)</span>
            <textarea
              rows={4}
              required
              value={bodyText}
              onChange={(e) => setBodyText(e.target.value)}
              placeholder="Escribe las novedades, cambios de mods o anuncios para tus jugadores..."
              className="w-full rounded-xl border border-white/10 bg-[#0F0C16] px-3.5 py-2.5 text-sm text-[#FAF6EE] placeholder-[#6E6382] focus:border-[#E5C57F] focus:outline-none resize-none"
            />
          </label>
          <div className="flex justify-end">
            <button
              type="submit"
              className="gold-cta rounded-xl px-5 py-2.5 text-xs font-bold tracking-[0.08em] text-[#171122] cursor-pointer"
            >
              Publicar en el diario
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Chronicle Index */}
        <aside className="lg:col-span-4 rounded-2xl border border-white/[0.08] bg-[#161121] divide-y divide-white/[0.06] overflow-hidden">
          {posts.map((post) => {
            const isSelected = activePost?.id === post.id;
            return (
              <button
                key={post.id}
                type="button"
                onClick={() => onSelectPost(post.id)}
                className={`block w-full p-5 text-left transition-colors cursor-pointer ${
                  isSelected ? 'bg-[#221A32]' : 'hover:bg-white/[0.02]'
                }`}
              >
                <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums text-[#9D90B2]">
                  <span className={isSelected ? 'text-[#E5C57F]' : ''}>{post.dateLabel}</span>
                  <span aria-hidden="true" className="text-white/25">
                    ·
                  </span>
                  <span>{post.category}</span>
                </div>
                <div className="mt-1.5 font-editorial text-base font-semibold text-[#FAF6EE]">
                  {post.title}
                </div>
                <p className="mt-1 text-xs text-[#9D90B2] line-clamp-2 leading-relaxed">
                  {post.summary}
                </p>
              </button>
            );
          })}
        </aside>

        {/* Right Article Reader */}
        {activePost && (
          <article className="lg:col-span-8 rounded-2xl border border-white/[0.08] bg-[#161121] p-7 sm:p-9 space-y-6">
            <div className="space-y-3 border-b border-white/[0.07] pb-6">
              <div className="flex items-center gap-2.5 text-xs font-mono tabular-nums text-[#E5C57F]">
                <span>{activePost.dateLabel}</span>
                <span aria-hidden="true" className="text-white/25">
                  ·
                </span>
                <span className="text-[#C8B899]">{activePost.category}</span>
              </div>
              <h2 className="font-editorial text-2xl sm:text-3xl font-semibold text-[#FAF6EE] [text-wrap:balance]">
                {activePost.title}
              </h2>
            </div>

            <div className="space-y-4 text-sm sm:text-[15px] leading-relaxed text-[#D8CFE4] max-w-[68ch]">
              {activePost.body.map((paragraph, idx) => (
                <p key={idx}>{paragraph}</p>
              ))}
            </div>
          </article>
        )}
      </div>
    </div>
  );
}
