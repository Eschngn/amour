<template>
  <CouplePageScaffold>
    <main class="relative z-10">
      <!--
        返回栏常驻：滚到空间内容任意位置都能直接回广场。
        从广场列表进来时走历史回退，恢复分页与滚动位置；直接打开时退回 /plaza。
        分类筛选保持在故事区原位置随页面滚动；只有它滚出视口后，
        才把「公开故事 + 篇数 + 分类」并入这条吸顶栏，与返回按钮组成吸顶组合。
      -->
      <StoryReturnBar
        ref="returnBarRef"
        label="返回恋爱广场"
        :to="returnTo || '/plaza'"
        :link="!canGoBack"
        solid
        aria-label="返回恋爱广场"
        @activate="goBack"
      >
        <template #title>
          <Transition name="sticky-category">
            <div v-if="stickyCategoryVisible && space" class="flex min-w-0 items-center gap-1.5 whitespace-nowrap">
              <span class="shrink-0 font-display text-sm font-bold text-rose-950 sm:text-base">公开故事</span>
              <span class="min-w-0 truncate rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-500">{{ storyCountLabel }}</span>
            </div>
          </Transition>
        </template>

        <template #panel>
          <Transition name="sticky-category">
            <div
              v-if="stickyCategoryVisible && space && stories.length"
              ref="stickyPanelRef"
              class="pointer-events-auto absolute inset-x-0 top-full z-10 border-b border-rose-100/80 bg-[rgba(252,250,247,0.97)] pb-1.5 pt-0.5 shadow-[0_16px_26px_-22px_rgba(190,24,93,0.5)] backdrop-blur-md sm:static sm:z-auto sm:ml-auto sm:w-auto sm:min-w-0 sm:border-0 sm:bg-transparent sm:p-0 sm:shadow-none sm:backdrop-blur-none"
            >
              <div class="mx-auto w-full max-w-5xl px-4 sm:mx-0 sm:max-w-none sm:px-0">
                <!-- 分类很多时在吸顶栏内横向滚动，不换行；与故事区里的分类是同一组状态。 -->
                <nav
                  class="-mx-0.5 flex min-w-0 gap-1.5 overflow-x-auto overscroll-x-contain px-0.5 py-1 sm:py-0.5"
                  aria-label="故事章节筛选"
                >
                  <button
                    v-for="option in storyCategoryOptions"
                    :key="`sticky-story-chapter-${option.id}`"
                    type="button"
                    :aria-pressed="activeStoryCategory === option.id"
                    :aria-label="`${option.name}，${option.count} 篇`"
                    class="inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300 focus-visible:ring-offset-1"
                    :class="activeStoryCategory === option.id
                      ? 'border-rose-300 bg-rose-500 text-white shadow-sm shadow-rose-200'
                      : 'border-rose-100 bg-white/70 text-rose-700/70 hover:border-rose-200 hover:bg-white'"
                    @click="selectStoryCategory(option.id)"
                  >
                    <span class="max-w-[8rem] truncate">{{ option.name }}</span>
                    <span
                      class="rounded-full px-1.5 text-[10px] font-bold"
                      :class="activeStoryCategory === option.id ? 'bg-white/25 text-white' : 'bg-rose-50 text-rose-500/80'"
                      >{{ option.count }}</span>
                  </button>
                </nav>
              </div>
            </div>
          </Transition>
        </template>
      </StoryReturnBar>

      <div class="mx-auto max-w-5xl px-4 pb-8 pt-2 sm:px-6 sm:pb-12 lg:px-8 lg:pb-16">

        <div v-if="loading" class="space-y-6" aria-label="正在加载公开情侣空间" aria-busy="true">
          <div class="h-14 animate-pulse rounded-2xl border border-rose-100 bg-white/55" />
          <div class="h-52 animate-pulse rounded-[2rem] border border-rose-100 bg-white/65" />
          <div class="space-y-5">
            <div class="h-48 animate-pulse rounded-[1.75rem] border border-rose-100 bg-white/65" />
            <div class="h-64 animate-pulse rounded-[1.75rem] border border-rose-100 bg-white/65" />
          </div>
        </div>

        <section
          v-else-if="loadError"
          class="rounded-[1.75rem] border border-rose-100 bg-white/80 px-6 py-16 text-center shadow-sm shadow-rose-100/40"
          role="alert"
        >
          <div class="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-rose-50 text-rose-400">
            <svg class="h-7 w-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
              <path d="M12 8v4M12 16h.01" stroke-linecap="round" />
              <path d="M10.3 3.8 2.9 17a2 2 0 0 0 1.7 3h14.8a2 2 0 0 0 1.7-3l-7.4-13.2a2 2 0 0 0-3.4 0Z" />
            </svg>
          </div>
          <h1 class="mt-4 font-display text-xl font-bold text-rose-950">这个公开空间暂时无法打开</h1>
          <p class="mx-auto mt-2 max-w-md text-sm leading-6 text-rose-700/55">{{ loadError }}</p>
          <div class="mt-5 flex flex-wrap justify-center gap-2">
            <button
              v-if="spaceId"
              type="button"
              class="rounded-full bg-rose-500 px-5 py-2.5 text-xs font-semibold text-white shadow-sm shadow-rose-200 transition hover:bg-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 focus-visible:ring-offset-2"
              @click="loadDetail"
            >
              重新加载
            </button>
            <button
              type="button"
              class="rounded-full border border-rose-200 bg-white px-5 py-2.5 text-xs font-semibold text-rose-600 transition hover:bg-rose-50"
              @click="goBack"
            >
              返回恋爱广场
            </button>
          </div>
        </section>

        <template v-else-if="space">
          <!-- 空间信息头部：不使用封面大图，保持信息密度与首屏可读性 -->
          <header class="overflow-hidden rounded-[2rem] border border-rose-100/80 bg-white/85 shadow-lg shadow-rose-100/40 backdrop-blur-sm">
            <div class="relative overflow-hidden bg-gradient-to-br from-rose-50 via-white to-pink-50/80 px-5 py-6 sm:px-8 sm:py-8">
              <div class="pointer-events-none absolute -right-12 -top-16 h-40 w-40 rounded-full bg-rose-100/70 blur-3xl" aria-hidden="true" />
              <div class="pointer-events-none absolute -bottom-20 left-1/4 h-32 w-32 rounded-full bg-fuchsia-100/60 blur-3xl" aria-hidden="true" />

              <div class="relative">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="inline-flex items-center gap-1.5 rounded-full border border-rose-200/80 bg-white/80 px-2.5 py-1 text-[10px] font-bold tracking-[0.14em] text-rose-600">
                    <span class="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
                    公开空间
                  </span>
                  <span v-if="isOwnPublicSpace" class="rounded-full border border-amber-200/80 bg-amber-50/80 px-2.5 py-1 text-[10px] font-semibold text-amber-700">
                    你的公开主页
                  </span>
                </div>

                <h1 class="mt-3 break-words font-display text-3xl font-bold leading-tight tracking-tight text-rose-950 sm:text-4xl">
                  {{ displayName }}
                </h1>

                <p class="mt-3 max-w-2xl whitespace-pre-line break-words text-sm leading-7 text-rose-800/65">
                  {{ description }}
                </p>

                <div class="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-rose-700/55">
                  <span class="inline-flex items-center gap-1.5">
                    <svg class="h-3.5 w-3.5 text-rose-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                      <rect x="3" y="5" width="18" height="16" rx="2" />
                      <path d="M16 3v4M8 3v4M3 11h18" stroke-linecap="round" />
                    </svg>
                    {{ togetherText }}
                  </span>
                  <span v-if="startDateText" class="inline-flex items-center gap-1.5">
                    <span class="h-1.5 w-1.5 rounded-full bg-rose-300" aria-hidden="true" />
                    {{ startDateText }}
                  </span>
                </div>
              </div>
            </div>

            <div class="border-t border-rose-100/80 p-5 sm:p-6">
              <dl class="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div class="rounded-2xl border border-rose-100/80 bg-rose-50/45 px-3 py-2.5 text-center">
                  <dt class="text-[10px] text-rose-700/45">空间成员</dt>
                  <dd class="mt-0.5 font-display text-lg font-bold tabular-nums text-rose-800">{{ members.length }}</dd>
                </div>
                <div class="rounded-2xl border border-rose-100/80 bg-rose-50/45 px-3 py-2.5 text-center">
                  <dt class="text-[10px] text-rose-700/45">公开故事</dt>
                  <dd class="mt-0.5 font-display text-lg font-bold tabular-nums text-rose-800">{{ counts.story }}</dd>
                </div>
                <div class="rounded-2xl border border-rose-100/80 bg-rose-50/45 px-3 py-2.5 text-center">
                  <dt class="text-[10px] text-rose-700/45">公开照片</dt>
                  <dd class="mt-0.5 font-display text-lg font-bold tabular-nums text-rose-800">{{ counts.photo }}</dd>
                </div>
                <div class="rounded-2xl border border-rose-100/80 bg-rose-50/45 px-3 py-2.5 text-center">
                  <dt class="text-[10px] text-rose-700/45">公开纪念日</dt>
                  <dd class="mt-0.5 font-display text-lg font-bold tabular-nums text-rose-800">{{ counts.anniversary }}</dd>
                </div>
              </dl>

              <div class="mt-5 flex flex-wrap items-center gap-3">
                <p class="text-[11px] font-semibold text-rose-700/50">成员</p>
                <div v-if="members.length" class="flex flex-wrap gap-2">
                  <div
                    v-for="(member, index) in members"
                    :key="member.amourId || member.displayName || index"
                    class="flex items-center gap-2 rounded-full border border-rose-100/80 bg-white/75 py-1 pl-1 pr-3"
                  >
                    <span
                      class="relative flex h-8 w-8 items-center justify-center overflow-hidden rounded-full bg-gradient-to-br from-rose-300 to-pink-400 text-[10px] font-bold text-white"
                      role="img"
                      :aria-label="`${member.displayName || '成员'}的头像`"
                    >
                      {{ initials(member.displayName) }}
                      <img
                        v-if="member.avatar"
                        :src="member.avatar"
                        :alt="member.displayName || '成员'"
                        class="absolute inset-0 h-full w-full object-cover"
                        @load="$event.currentTarget.style.display = ''"
                        @error="$event.currentTarget.style.display = 'none'"
                      >
                    </span>
                    <span class="max-w-[10rem] truncate text-xs font-semibold text-rose-800">{{ member.displayName || '恋人' }}</span>
                    <span class="text-[10px] text-rose-700/40">{{ formatMemberRole(member.memberRole) }}</span>
                  </div>
                </div>
                <span v-else class="text-xs text-rose-700/45">成员信息暂未公开</span>
              </div>
            </div>
          </header>

          <div class="mt-8 grid items-start gap-8">
            <div class="min-w-0 space-y-10">
              <!--
                故事区块保持原布局：标题、篇数与章节筛选回到列表上方，随页面正常滚动。
                分类行滚出视口后，再由吸顶栏展示同一组分类（见页面顶部的 panel 插槽）。
              -->
              <section aria-labelledby="public-stories-heading" class="rounded-[1.75rem] border border-rose-100/80 bg-white/80 shadow-sm shadow-rose-100/30">
                <div class="px-5 pt-5 sm:px-7 sm:pt-7">
                  <div class="flex flex-wrap items-end justify-between gap-3">
                    <div>
                      <h2 id="public-stories-heading" class="font-display text-2xl font-bold text-rose-950">公开故事</h2>
                    </div>
                    <span class="rounded-full bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-500">{{ storyCountLabel }}</span>
                  </div>

                  <!-- 章节筛选：保持在原位置随页面滚动，分类很多时横向滚动，不换行。 -->
                  <nav
                    ref="storyCategoryRef"
                    v-if="stories.length"
                    class="-mx-1 mt-4 flex max-w-full gap-2 overflow-x-auto overscroll-x-contain px-1 pb-1"
                    aria-label="故事章节筛选"
                  >
                    <button
                      v-for="option in storyCategoryOptions"
                      :key="`story-chapter-${option.id}`"
                      type="button"
                      :aria-pressed="activeStoryCategory === option.id"
                      :aria-label="`${option.name}，${option.count} 篇`"
                      class="inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300 focus-visible:ring-offset-1"
                      :class="activeStoryCategory === option.id
                        ? 'border-rose-300 bg-rose-500 text-white shadow-sm shadow-rose-200'
                        : 'border-rose-100 bg-white/70 text-rose-700/70 hover:border-rose-200 hover:bg-white'"
                      @click="selectStoryCategory(option.id)"
                    >
                      <span class="max-w-[8rem] truncate">{{ option.name }}</span>
                      <span
                        class="rounded-full px-1.5 text-[10px] font-bold"
                        :class="activeStoryCategory === option.id ? 'bg-white/25 text-white' : 'bg-rose-50 text-rose-500/80'"
                        >{{ option.count }}</span>
                    </button>
                  </nav>
                </div>

                <div ref="storyListStartRef" class="px-5 pb-5 sm:px-7 sm:pb-7">
                  <div v-if="!stories.length" class="mt-5 rounded-2xl border border-dashed border-rose-200 bg-white/55 px-5 py-10 text-center">
                    <p class="font-display text-base font-semibold text-rose-800/70">还没有公开的故事</p>
                  </div>

                  <!-- 分类下没有内容（例如筛选与刷新交错）时给出回到全部故事的入口，不改变原空态文案。 -->
                  <div v-else-if="!filteredStories.length" class="mt-5 rounded-2xl border border-dashed border-rose-200 bg-white/55 px-5 py-8 text-center">
                    <p class="font-display text-base font-semibold text-rose-800/70">这个章节下还没有公开的故事</p>
                    <button
                      type="button"
                      class="mt-3 inline-flex items-center rounded-full bg-rose-500 px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 focus-visible:ring-offset-2"
                      @click="selectStoryCategory(CATEGORY_ALL_ID)"
                    >
                      查看全部故事
                    </button>
                  </div>

                  <ol v-else ref="storyListRef" class="mt-5 space-y-3">
                    <li
                      v-for="story in pagedStories"
                      :key="story.storyId"
                      class="overflow-hidden rounded-2xl border border-rose-100/80 bg-rose-50/25 p-4"
                    >
                      <!-- items-start + 固定封面高度：封面不会被长标题或长摘要拉伸 -->
                      <div
                        class="grid items-start gap-3 sm:gap-4"
                        :class="story.coverImage ? 'sm:grid-cols-[10rem_minmax(0,1fr)]' : ''"
                      >
                        <div v-if="story.coverImage" class="relative h-40 w-full overflow-hidden rounded-xl bg-rose-100/60 sm:h-36">
                          <img
                            v-if="!failedImages[`story-cover-${story.storyId}`]"
                            :src="story.coverImage"
                            :alt="story.title || '公开故事封面'"
                            class="h-full w-full object-cover"
                            loading="lazy"
                            @error="markImageFailed(`story-cover-${story.storyId}`)"
                          >
                          <div v-else class="absolute inset-0 flex items-center justify-center text-2xl text-rose-300" aria-hidden="true">♥</div>
                        </div>

                        <div class="min-w-0">
                          <div class="flex flex-wrap items-center gap-2 text-[11px] text-rose-600/50">
                            <time>{{ formatSpaceContentDateTime(story.happenedTime, story.showTime, '') }}</time>
                            <span v-if="story.location" class="text-rose-200">/</span>
                            <span v-if="story.location" class="inline-flex min-w-0 items-center gap-1">
                              <svg class="h-3 w-3 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                                <path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Z" />
                                <circle cx="12" cy="10" r="2.5" />
                              </svg>
                              <span class="truncate">{{ story.location }}</span>
                            </span>
                            <span v-if="story.tagLabel" class="rounded-full border px-2 py-0.5 text-[10px] font-semibold" :style="storyTagStyle(story)">{{ story.tagLabel }}</span>
                            <!-- 章节名胶囊：与标签胶囊同尺寸，用虚线边框区分；缺失章节时显示「未分类」并保持行高一致。 -->
                            <span
                              class="inline-flex min-w-0 max-w-[10rem] items-center gap-1 rounded-full border border-dashed px-2 py-0.5 text-[10px] font-semibold"
                              :class="story.chapterName
                                ? 'border-rose-200 bg-white/70 text-rose-500/80'
                                : 'border-rose-200/70 bg-transparent text-rose-400/70'"
                              :title="storyChapterName(story)"
                            >
                              <span aria-hidden="true">#</span>
                              <span class="truncate">{{ storyChapterName(story) }}</span>
                            </span>
                          </div>

                          <h3 class="mt-2 break-words font-display text-lg font-bold leading-snug text-rose-950">{{ story.title || '未命名故事' }}</h3>
                          <p
                            v-if="storySummary(story)"
                            class="mt-2 line-clamp-3 break-words text-sm leading-6 text-rose-800/65"
                          >
                            {{ storySummary(story) }}
                          </p>

                          <div class="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
                            <span
                              v-if="story.hasContent"
                              class="inline-flex items-center rounded-full bg-white/70 px-2.5 py-1 text-[11px] font-semibold text-rose-700/50"
                            >
                              {{ storyWordCount(story) }}
                            </span>
                            <!-- 列表只展示摘要，完整正文进入独立公开详情页按需加载 -->
                            <RouterLink
                              v-if="story.hasContent"
                              :to="publicStoryLink(story)"
                              class="group inline-flex items-center gap-1.5 rounded-full bg-rose-500 px-4 py-2 text-xs font-semibold text-white shadow-sm shadow-rose-200 transition hover:bg-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 focus-visible:ring-offset-2"
                              :aria-label="`阅读全文：${story.title || '未命名故事'}`"
                            >
                              阅读全文
                              <svg
                                class="h-3.5 w-3.5 transition-transform duration-200 group-hover:translate-x-0.5"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                stroke-width="2"
                                aria-hidden="true"
                              >
                                <path d="M5 12h14m-6-6 6 6-6 6" stroke-linecap="round" stroke-linejoin="round" />
                              </svg>
                            </RouterLink>
                            <span v-else class="text-xs text-rose-700/45">这篇故事还没有正文</span>
                          </div>
                        </div>
                      </div>
                    </li>
                  </ol>

                  <PlazaListPagination
                    label="故事"
                    :page="storyPager.page"
                    :page-count="storyPager.pageCount"
                    :total="storyPager.total"
                    @prev="changePage('story', -1)"
                    @next="changePage('story', 1)"
                  />
                </div>
              </section>

              <section aria-labelledby="public-photos-heading" class="rounded-[1.75rem] border border-rose-100/80 bg-white/80 p-5 shadow-sm shadow-rose-100/30 sm:p-7">
                <div class="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <h2 id="public-photos-heading" class="font-display text-2xl font-bold text-rose-950">公开照片</h2>
                  </div>
                  <span class="rounded-full bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-500">{{ photoCountLabel }}</span>
                </div>

                <!-- 相册分类筛选：与故事章节筛选同样横向滚动，移动端不换行。 -->
                <nav
                  v-if="photos.length"
                  class="-mx-1 mt-4 flex max-w-full gap-2 overflow-x-auto overscroll-x-contain px-1 pb-1"
                  aria-label="照片分类筛选"
                >
                  <button
                    v-for="option in photoCategoryOptions"
                    :key="`photo-category-${option.id}`"
                    type="button"
                    :aria-pressed="activePhotoCategory === option.id"
                    :aria-label="`${option.name}，${option.count} 张`"
                    class="inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300 focus-visible:ring-offset-1"
                    :class="activePhotoCategory === option.id
                      ? 'border-rose-300 bg-rose-500 text-white shadow-sm shadow-rose-200'
                      : 'border-rose-100 bg-white/70 text-rose-700/70 hover:border-rose-200 hover:bg-white'"
                    @click="photoCategoryId = option.id"
                  >
                    <span class="max-w-[8rem] truncate">{{ option.name }}</span>
                    <span
                      class="rounded-full px-1.5 text-[10px] font-bold"
                      :class="activePhotoCategory === option.id ? 'bg-white/25 text-white' : 'bg-rose-50 text-rose-500/80'"
                    >{{ option.count }}</span>
                  </button>
                </nav>

                <div v-if="!photos.length" class="mt-5 rounded-2xl border border-dashed border-rose-200 bg-white/55 px-5 py-10 text-center">
                  <p class="font-display text-base font-semibold text-rose-800/70">还没有公开的照片</p>
                </div>

                <!-- 该分类下没有公开照片时提供一键回到全部照片，不改变原空态文案。 -->
                <div v-else-if="!filteredPhotos.length" class="mt-5 rounded-2xl border border-dashed border-rose-200 bg-white/55 px-5 py-8 text-center">
                  <p class="font-display text-base font-semibold text-rose-800/70">这个分类下还没有公开的照片</p>
                  <button
                    type="button"
                    class="mt-3 inline-flex items-center rounded-full bg-rose-500 px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 focus-visible:ring-offset-2"
                    @click="photoCategoryId = CATEGORY_ALL_ID"
                  >
                    查看全部照片
                  </button>
                </div>

                <!-- 长列表优化：移动端保持 2 列（375px 下仍是可点击尺寸），sm 起加密到 4 列、lg 起 5 列，避免无止境下拉。 -->
                <div v-else class="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-5">
                  <figure
                    v-for="photo in pagedPhotos"
                    :key="photo.photoId"
                    class="group relative aspect-square overflow-hidden rounded-2xl border border-rose-100/80 bg-rose-50/60"
                  >
                    <img
                      v-if="photoCover(photo) && !failedImages[`photo-${photo.photoId}`]"
                      :src="photoCover(photo)"
                      :alt="photo.title || '公开照片'"
                      class="h-full w-full object-cover transition duration-500 group-hover:scale-105"
                      loading="lazy"
                      @error="markImageFailed(`photo-${photo.photoId}`)"
                    >
                    <div v-else class="flex h-full w-full flex-col items-center justify-center gap-2 px-3 text-center text-rose-300">
                      <span class="font-display text-3xl" aria-hidden="true">◫</span>
                      <span class="text-[10px] text-rose-400/70">暂无图片</span>
                    </div>
                    <!-- 多图笔记在封面右上角标注图片数量，提示点开后可浏览全部图片。 -->
                    <span
                      v-if="photoImageCount(photo) > 1 && photoCover(photo) && !failedImages[`photo-${photo.photoId}`]"
                      class="pointer-events-none absolute right-2 top-2 z-20 inline-flex items-center gap-1 rounded-full bg-rose-950/70 px-2 py-0.5 text-[10px] font-semibold text-white"
                      aria-hidden="true"
                    >
                      <span aria-hidden="true">▤</span>{{ photoImageCount(photo) }}
                    </span>
                    <!-- 透明按钮覆盖图片区域：保持原有卡片结构，同时提供键盘可访问的大图与描述入口。 -->
                    <button
                      v-if="photoCover(photo) && !failedImages[`photo-${photo.photoId}`]"
                      type="button"
                      class="absolute inset-0 z-10 rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-rose-300"
                      :aria-label="photoImageCount(photo) > 1
                        ? `查看照片大图和描述：${photo.title || '公开照片'}（共 ${photoImageCount(photo)} 张）`
                        : `查看照片大图和描述：${photo.title || '公开照片'}`"
                      @click="openPhotoPreview(photo, $event)"
                    />
                    <figcaption class="pointer-events-none absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-rose-950/85 via-rose-950/40 to-transparent p-3 pt-8">
                      <div class="min-w-0">
                        <!--
                          相册分类：与地点合并进同一行元信息，卡片最多仍是「标题 + 两行描述 + 一行元信息」，
                          不会因为新增分类而把图注撑高、压到封面以外的区域。缺失分类时沿用「共同回忆」兜底文案。
                        -->
                        <p class="mb-1 flex min-w-0 items-center gap-1 text-[10px] font-semibold text-white/85">
                          <span class="shrink-0 text-white/60" aria-hidden="true">#</span>
                          <span class="truncate">{{ photoCategoryName(photo) }}</span>
                          <template v-if="photo.location">
                            <span class="shrink-0 text-white/35" aria-hidden="true">/</span>
                            <span class="truncate font-normal text-white/65">{{ photo.location }}</span>
                          </template>
                        </p>
                        <p class="truncate text-xs font-semibold text-white">{{ photo.title || '未命名照片' }}</p>
                        <p v-if="photoDescription(photo)" class="mt-0.5 line-clamp-2 break-words text-[10px] leading-4 text-white/80">{{ photoDescription(photo) }}</p>
                      </div>
                    </figcaption>
                  </figure>
                </div>

                <PlazaListPagination
                  label="照片"
                  :page="photoPager.page"
                  :page-count="photoPager.pageCount"
                  :total="photoPager.total"
                  @prev="changePage('photo', -1)"
                  @next="changePage('photo', 1)"
                />
              </section>

              <section aria-labelledby="public-anniversaries-heading" class="rounded-[1.75rem] border border-rose-100/80 bg-white/80 p-5 shadow-sm shadow-rose-100/30 sm:p-7">
                <div class="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <h2 id="public-anniversaries-heading" class="font-display text-2xl font-bold text-rose-950">公开纪念日</h2>
                  </div>
                  <span class="rounded-full bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-500">{{ counts.anniversary }} 个</span>
                </div>

                <div v-if="!anniversaries.length" class="mt-5 rounded-2xl border border-dashed border-rose-200 bg-white/55 px-5 py-10 text-center">
                  <p class="font-display text-base font-semibold text-rose-800/70">还没有公开的纪念日</p>
                </div>

                <div v-else class="mt-5 grid gap-3 sm:grid-cols-2">
                  <article
                    v-for="anniversary in pagedAnniversaries"
                    :key="anniversary.anniversaryId"
                    class="rounded-2xl border border-rose-100/80 bg-rose-50/30 p-4 transition duration-300 hover:shadow-sm"
                    :style="anniversaryCardStyle(anniversary)"
                  >
                    <div class="flex items-start gap-3">
                      <span
                        class="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl text-[11px] font-bold shadow-sm"
                        :style="anniversaryTileStyle(anniversary)"
                        aria-hidden="true"
                      >
                        {{ monthDay(anniversary.anniversaryDate) }}
                      </span>
                      <div class="min-w-0">
                        <p class="text-[10px] font-medium tracking-wide text-rose-500/70">{{ formatRepeatType(anniversary.repeatType) }}</p>
                        <h3 class="mt-1 break-words font-display text-base font-bold text-rose-950">{{ anniversary.title || '未命名纪念日' }}</h3>
                        <p v-if="anniversary.description" class="mt-1.5 line-clamp-3 break-words text-xs leading-5 text-rose-800/60">{{ anniversary.description }}</p>
                        <div class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-rose-700/45">
                          <span>{{ formatSpaceDate(anniversary.anniversaryDate) }}</span>
                          <span v-if="anniversary.location" class="inline-flex min-w-0 items-center gap-1">
                            <span class="h-1 w-1 rounded-full" :style="anniversaryDotStyle(anniversary)" aria-hidden="true" />
                            <span class="truncate">{{ anniversary.location }}</span>
                          </span>
                        </div>
                      </div>
                    </div>
                  </article>
                </div>

                <PlazaListPagination
                  label="纪念日"
                  :page="anniversaryPager.page"
                  :page-count="anniversaryPager.pageCount"
                  :total="anniversaryPager.total"
                  @prev="changePage('anniversary', -1)"
                  @next="changePage('anniversary', 1)"
                />
              </section>
            </div>

          </div>
        </template>

        <section v-else class="rounded-[1.75rem] border border-dashed border-rose-200 bg-white/60 px-6 py-16 text-center">
          <span class="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-rose-50 text-2xl text-rose-300" aria-hidden="true">♡</span>
          <h1 class="mt-4 font-display text-xl font-bold text-rose-950">没有找到这个公开空间</h1>
          <p class="mt-2 text-sm text-rose-700/50">它可能还没有公开，或者链接已经失效。</p>
          <button
            type="button"
            class="mt-5 inline-flex rounded-full bg-rose-500 px-5 py-2.5 text-xs font-semibold text-white transition hover:bg-rose-600"
            @click="goBack"
          >
            返回恋爱广场
          </button>
        </section>
      </div>
    </main>

    <SpaceImagePreview
      :open="photoPreviewOpen"
      :images="publicPhotoPreviews"
      :initial-index="photoPreviewIndex"
      variant="plaza"
      @close="photoPreviewOpen = false"
    />
  </CouplePageScaffold>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import CouplePageScaffold from '@/components/frontend/CouplePageScaffold.vue'
import StoryReturnBar from '@/components/frontend/StoryReturnBar.vue'
import SpaceImagePreview from '@/components/frontend/space-studio/SpaceImagePreview.vue'
import PlazaListPagination from '@/components/frontend/PlazaListPagination.vue'
import { fetchPublicSpaceDetail } from '@/api/gallery'
import {
  slicePlazaContentPage,
  stepPlazaContentPage,
} from '@/utils/plazaContentPager'
import { buildPublicPhotoPreviews } from '@/utils/imagePreview'
import { photoCoverImage, resolvePhotoImages } from '@/utils/photoImages'
import { useFrontendSpace } from '@/composables/useFrontendSpace'
import {
  formatCount,
  formatMemberRole,
  formatRepeatType,
  formatSpaceContentDateTime,
  formatSpaceDate,
  formatTogetherText,
  parseSpaceDateTime,
} from '@/utils/spaceFormat'
import {
  DEFAULT_THEME_COLOR,
  accentTextColor,
  contrastTextColor,
  softenHexColor,
  themeBorderColor,
} from '@/utils/themeColor'
import { readSpaceErrorMessage } from '@/utils/spaceState'
import {
  PLAZA_LIST_PATH,
  buildReturnTarget,
  isPlazaListPath,
  resolvePublicSpaceDetailReturn,
  withReturnState,
} from '@/utils/listViewState'
import { useDetailReturnTarget } from '@/composables/useDetailReturnTarget'
import { restoreScrollPosition } from '@/utils/scrollRestore'
import { useListViewSnapshot } from '@/composables/useListViewSnapshot'
import {
  resolveStickyOffset,
  resolveStickyScrollTop,
} from '@/utils/stickyScrollTarget'
import {
  CATEGORY_ALL_ID,
  CATEGORY_UNASSIGNED_NAME,
  PHOTO_CATEGORY_FALLBACK_NAME,
  buildCategoryOptions,
  filterByCategory,
  formatCategoryCountLabel,
  resolveActiveCategory,
  resolveCategoryName,
} from '@/utils/plazaCategoryFilter'

const route = useRoute()
const { spaceStatus, isSpaceReady } = useFrontendSpace()

/**
 * 公开空间也是“可返回的浏览位置”：从公开故事详情退回来时恢复滚动位置，
 * 刷新后也能停在原处。快照绑定在 /plaza/:spaceId 这一条历史记录上。
 */
const {
  snapshot: savedListView,
} = useListViewSnapshot({
  route,
  // 连同三个列表的页码一起存入快照：从公开故事详情返回时停回原来的分页位置。
  collect: () => ({
    storyPage: storyPage.value,
    photoPage: photoPage.value,
    anniversaryPage: anniversaryPage.value,
  }),
})

let cancelScrollRestore = null

/**
 * 返回恋爱广场：从广场列表进来时历史回退（恢复分页与滚动），
 * 直接打开时退回 /plaza。
 */
const {
  returnTo,
  canGoBack,
  goBack,
} = useDetailReturnTarget({
  resolveReturn: resolvePublicSpaceDetailReturn,
  isAllowedReturnPath: isPlazaListPath,
  fallbackPath: PLAZA_LIST_PATH,
})

const space = ref(null)
const loading = ref(true)
const loadError = ref('')
const failedImages = ref({})
const photoPreviewOpen = ref(false)
const photoPreviewIndex = ref(0)
let detailRequestId = 0

const spaceId = computed(() => {
  const raw = Array.isArray(route.params.spaceId) ? route.params.spaceId[0] : route.params.spaceId
  const value = Number(raw)
  return Number.isInteger(value) && value > 0 ? value : null
})
const displayName = computed(() => space.value?.spaceName || '未命名情侣空间')
const description = computed(() => (
  space.value?.description || 'Ta 们还没有写下简介。'
))
const members = computed(() => (Array.isArray(space.value?.members) ? space.value.members : []))
const stories = computed(() => (Array.isArray(space.value?.stories) ? space.value.stories : []))
const photos = computed(() => (Array.isArray(space.value?.photos) ? space.value.photos : []))
// 只把允许公开展示的字段交给预览层，描述为空时组件不会渲染空白说明区。
const publicPhotoPreviews = computed(() => buildPublicPhotoPreviews(photos.value))

/** 卡片封面统一取 `images[0]`，旧单图数据回退 `url`。 */
function photoCover(photo) {
  return photoCoverImage(photo)
}

/** 该笔记的图片张数，用于卡片角标与无障碍文案；旧单图数据记为 1 张。 */
function photoImageCount(photo) {
  return resolvePhotoImages(photo).length
}
// 列表刷新、空间切换或照片被删除时关闭详情，避免旧照片描述残留。
watch(publicPhotoPreviews, () => {
  photoPreviewOpen.value = false
})
const anniversaries = computed(() => (
  Array.isArray(space.value?.anniversaries) ? space.value.anniversaries : []
))

/* ------------------------------------------------------------------ *
 * 分类筛选：故事按章节（chapterId/chapterName）、照片按相册分类
 * （photoCategoryId/categoryName）分组。去重、计数、兜底都在
 * `@/utils/plazaCategoryFilter` 中完成，页面只负责持有选中状态。
 * ------------------------------------------------------------------ */
const storyCategoryId = ref(CATEGORY_ALL_ID)
const photoCategoryId = ref(CATEGORY_ALL_ID)

/**
 * 吸顶组合与故事列表：
 * - returnBarRef：返回栏元素，用来量吸顶偏移；
 * - storyCategoryRef：故事区里原位置的分类行，用来判断它是否滚出视口；
 * - stickyPanelRef：分类滚出视口后，挂在返回栏下方的分类面板；
 * - storyListStartRef / storyListRef：切换章节后把列表首项定位到吸顶组合下方。
 */
const returnBarRef = ref(null)
const storyCategoryRef = ref(null)
const stickyPanelRef = ref(null)
const storyListStartRef = ref(null)
const storyListRef = ref(null)

/**
 * 分类行是否已经滚出视口（被吸顶栏盖住）。
 * 为 true 时才把「公开故事 + 篇数 + 分类」并入吸顶栏，和返回按钮组成吸顶组合。
 */
const stickyCategoryVisible = ref(false)
let stickySyncFrame = 0

const storyCategoryOptions = computed(() => buildCategoryOptions(stories.value, 'chapterId', 'chapterName'))
const photoCategoryOptions = computed(() => buildCategoryOptions(photos.value, 'photoCategoryId', 'categoryName'))

/** 数据刷新后若旧分类已不存在，回退到「全部」，避免筛选条与列表错位。 */
const activeStoryCategory = computed(() => resolveActiveCategory(storyCategoryOptions.value, storyCategoryId.value))
const activePhotoCategory = computed(() => resolveActiveCategory(photoCategoryOptions.value, photoCategoryId.value))

const filteredStories = computed(() => filterByCategory(stories.value, 'chapterId', activeStoryCategory.value))
const filteredPhotos = computed(() => filterByCategory(photos.value, 'photoCategoryId', activePhotoCategory.value))

/* ------------------------------------------------------------------ *
 * 列表分页：详情页接口一次返回整段列表，分页只在前端截取当前页，不重复请求。
 * 每页数量沿用前端广场 LovePlazaPage 的 PAGE_SIZE = 9（见下方常量）。
 * 少于 / 等于一页时分页控件不渲染，不增加多余操作。
 * ------------------------------------------------------------------ */
const PLAZA_DETAIL_PAGE_SIZE = 9

const storyPage = ref(1)
const photoPage = ref(1)
const anniversaryPage = ref(1)

const storyPager = computed(() => slicePlazaContentPage(filteredStories.value, storyPage.value, PLAZA_DETAIL_PAGE_SIZE))
const photoPager = computed(() => slicePlazaContentPage(filteredPhotos.value, photoPage.value, PLAZA_DETAIL_PAGE_SIZE))
const anniversaryPager = computed(() => slicePlazaContentPage(anniversaries.value, anniversaryPage.value, PLAZA_DETAIL_PAGE_SIZE))

const pagedStories = computed(() => storyPager.value.items)
const pagedPhotos = computed(() => photoPager.value.items)
const pagedAnniversaries = computed(() => anniversaryPager.value.items)

/** 分类切换后列表变短时把页码夹回有效范围，避免出现空白页。 */
watch(activeStoryCategory, () => {
  storyPage.value = Math.min(storyPage.value, storyPager.value.pageCount)
})
watch(activePhotoCategory, () => {
  photoPage.value = Math.min(photoPage.value, photoPager.value.pageCount)
})

/** 布局测量存在亚像素误差：临界判断留 0.5px 容差，避免整行已盖住但少滚几十分之一像素时不切换。 */
const STICKY_CATEGORY_TOLERANCE = 0.5

/**
 * 判断分类行是否已被吸顶栏盖住，并在「完全盖住」与「完全露出」两个时机切换状态。
 *
 * - 展开：分类行底边越过返回栏底边，说明整行已经滚到栏上方、用户看不到它；
 * - 收起：分类行顶边回到吸顶组合底边之下，说明原位置的分类重新完整可见。
 * 两个判断分别看行底与行顶，天然形成一段滞后区间：滚动到临界位置不会来回切换。
 */
function syncStickyCategory() {
  stickySyncFrame = 0
  if (typeof window === 'undefined') return
  const category = storyCategoryRef.value
  const bar = returnBarRef.value?.barEl || null
  if (!category || !bar) {
    stickyCategoryVisible.value = false
    return
  }

  const barRect = bar.getBoundingClientRect()
  const categoryRect = category.getBoundingClientRect()

  if (!stickyCategoryVisible.value) {
    if (categoryRect.bottom <= barRect.bottom + STICKY_CATEGORY_TOLERANCE) stickyCategoryVisible.value = true
    return
  }

  // 面板挂在栏下时，要等原位置的分类整行露出面板底边才收起，避免半遮挡时消失。
  const panel = stickyPanelRef.value
  const coverBottom = Math.max(barRect.bottom, panel ? panel.getBoundingClientRect().bottom : 0)
  if (categoryRect.top >= coverBottom - STICKY_CATEGORY_TOLERANCE) stickyCategoryVisible.value = false
}

/** 滚动/缩放事件只排一次测量，避免同一帧内重复读写布局。 */
function scheduleStickyCategorySync() {
  if (stickySyncFrame || typeof window === 'undefined') return
  stickySyncFrame = window.requestAnimationFrame(syncStickyCategory)
}

/**
 * 点击章节后把该章节故事列表的首项定位到吸顶组合下方。
 *
 * 定位时机：等筛选后的列表渲染完成再量尺寸，列表长度变化不会让目标位置失准。
 * 定位方式：一次瞬时滚动。分类切换会让页面瞬间变短，浏览器会先把滚动位置
 * 夹到新的页面底部；若接着用平滑滚动，用户就会先看到底部、再被拉回列表开头。
 * 在 DOM 更新后的同一帧内直接写入目标位置，既不会多滚一段，也不会闪现中间位置。
 */
function scrollStoryListIntoView() {
  if (typeof window === 'undefined') return
  const bar = returnBarRef.value?.barEl || null
  const listStart = storyListStartRef.value
  if (!bar || !listStart) return

  // 目标优先取列表首项；分类为空时退回到列表容器（空态提示）的开头。
  const firstItem = storyListRef.value ? storyListRef.value.querySelector('li') : null
  const target = firstItem || listStart

  const barRect = bar.getBoundingClientRect()
  const targetRect = target.getBoundingClientRect()
  // 分类滚出视口后，栏下还挂着分类面板：列表要落到整个吸顶组合下方。
  const panel = stickyPanelRef.value
  const coverBottom = Math.max(barRect.bottom, panel ? panel.getBoundingClientRect().bottom : 0)
  const desiredTop = resolveStickyScrollTop({
    targetTop: targetRect.top + window.scrollY,
    stickyOffset: resolveStickyOffset(
      window.getComputedStyle(bar),
      window.getComputedStyle(document.documentElement),
    ),
    stickyHeight: coverBottom - barRect.top,
    maxScroll: Math.max(0, document.documentElement.scrollHeight - window.innerHeight),
  })
  // 首项已经在吸顶栏下方可见：保持当前阅读位置，不再往回调。
  if (desiredTop >= window.scrollY - 1) return

  window.scrollTo({ top: desiredTop, behavior: 'auto' })
}

/**
 * 选中故事章节。
 *
 * 先更新筛选，等列表重新渲染后再量位置：
 * 过滤会改变列表长度与页面高度，用旧 DOM 计算滚动目标会偏。
 */
function selectStoryCategory(id) {
  if (storyCategoryId.value !== id) {
    storyCategoryId.value = id
  }
  nextTick(scrollStoryListIntoView)
}

function changePage(kind, step) {
  const pageRef = kind === 'story' ? storyPage : kind === 'photo' ? photoPage : anniversaryPage
  const pageCount = kind === 'story'
    ? storyPager.value.pageCount
    : kind === 'photo' ? photoPager.value.pageCount : anniversaryPager.value.pageCount
  const next = stepPlazaContentPage(pageRef.value, step, pageCount)
  if (next) pageRef.value = next
}

const storyCountLabel = computed(() => formatCategoryCountLabel({
  selectedId: activeStoryCategory.value,
  filteredCount: filteredStories.value.length,
  totalCount: stories.value.length,
  unit: '篇',
}))

const photoCountLabel = computed(() => formatCategoryCountLabel({
  selectedId: activePhotoCategory.value,
  filteredCount: filteredPhotos.value.length,
  totalCount: photos.value.length,
  unit: '张',
}))

/** 故事卡片上的章节名；缺失章节时显示「未分类」，保证元信息行高度稳定。 */
function storyChapterName(story) {
  return resolveCategoryName(story, 'chapterName', CATEGORY_UNASSIGNED_NAME)
}

/** 照片卡片上的相册分类名；缺失分类时沿用相册页的「共同回忆」兜底文案。 */
function photoCategoryName(photo) {
  return resolveCategoryName(photo, 'categoryName', PHOTO_CATEGORY_FALLBACK_NAME)
}

function storyAccent() {
  return DEFAULT_THEME_COLOR
}

/**
 * 列表展示文案：优先用户摘要，摘要为空时回退到后端生成的纯文本预览。
 * 两者都没有时返回空字符串，由“还没有正文”提示兜底。
 */
function storySummary(story) {
  const summary = typeof story?.summary === 'string' ? story.summary.trim() : ''
  if (summary) return summary
  return typeof story?.contentPreview === 'string' ? story.contentPreview.trim() : ''
}

function storyWordCount(story) {
  const count = Number(story?.contentLength)
  return Number.isFinite(count) && count > 0 ? `约 ${count.toLocaleString('zh-CN')} 字` : ''
}

function storyTagStyle(story) {
  const accent = storyAccent(story)
  return {
    backgroundColor: softenHexColor(accent),
    borderColor: themeBorderColor(accent),
    color: accentTextColor(accent),
  }
}

function anniversaryAccent() {
  return DEFAULT_THEME_COLOR
}

function anniversaryTileStyle(item) {
  const accent = anniversaryAccent(item)
  return {
    backgroundColor: accent,
    color: contrastTextColor(accent),
  }
}

function anniversaryCardStyle(item) {
  return { borderColor: themeBorderColor(anniversaryAccent(item), DEFAULT_THEME_COLOR, 0.3) }
}

function anniversaryDotStyle(item) {
  return { backgroundColor: anniversaryAccent(item) }
}

const counts = computed(() => ({
  story: formatCount(space.value?.publicStoryCount ?? stories.value.length),
  photo: formatCount(space.value?.publicPhotoCount ?? photos.value.length),
  anniversary: formatCount(space.value?.publicAnniversaryCount ?? anniversaries.value.length),
}))
const togetherText = computed(() => formatTogetherText(space.value?.loveStartTime))
const startDateText = computed(() => {
  const date = formatSpaceDate(space.value?.loveStartTime, '')
  return date ? `开始于 ${date}` : ''
})
const isOwnPublicSpace = computed(() => (
  isSpaceReady.value
  && Number(spaceStatus.value?.spaceId) === Number(space.value?.spaceId)
))
function initials(name) {
  return String(name || '恋人').trim().slice(0, 2).toUpperCase()
}

function markImageFailed(key) {
  failedImages.value = { ...failedImages.value, [key]: true }
}

/** 照片描述为空或仅空白时不渲染说明区域，避免卡片出现空白间距。 */
function photoDescription(photo) {
  const value = photo?.description
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * 公开故事详情链接：携带当前公开空间作为返回来源，
 * 从故事详情返回时回到这个空间（滚动位置由浏览器与快照共同保证）。
 */
function publicStoryLink(story) {
  return withReturnState(
    `/plaza/${spaceId.value}/story/${story.storyId}`,
    buildReturnTarget(route.fullPath),
  )
}

/** 打开公开照片大图：图片下方展示标题、描述与拍摄信息。 */
function openPhotoPreview(photo, event) {
  const index = publicPhotoPreviews.value.findIndex(item => String(item.id) === String(photo?.photoId))
  if (index < 0) return
  if (event?.currentTarget instanceof HTMLElement) {
    event.currentTarget.focus({ preventScroll: true })
  }
  photoPreviewIndex.value = index
  photoPreviewOpen.value = true
}

function monthDay(value) {
  const date = parseSpaceDateTime(value)
  if (!date) return '—'
  return `${String(date.getMonth() + 1).padStart(2, '0')}.${String(date.getDate()).padStart(2, '0')}`
}

function sanitizePage(value) {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed > 0 ? Math.min(parsed, 100) : 1
}

async function loadDetail({ restoreScroll = false, restoreScrollY = 0, pageState = null } = {}) {
  const id = spaceId.value
  const requestId = ++detailRequestId

  space.value = null
  failedImages.value = {}
  photoPreviewOpen.value = false
  loadError.value = ''
  // 空间内容重新加载后分类行会重新渲染，先收起吸顶组合，等新内容渲染完再按实际位置判断。
  stickyCategoryVisible.value = false
  // 切换空间后旧分类必然失效，直接回到「全部」，避免筛选条残留上一次的选中态。
  storyCategoryId.value = CATEGORY_ALL_ID
  photoCategoryId.value = CATEGORY_ALL_ID
  storyPage.value = sanitizePage(pageState?.storyPage)
  photoPage.value = sanitizePage(pageState?.photoPage)
  anniversaryPage.value = sanitizePage(pageState?.anniversaryPage)

  if (!id) {
    loading.value = false
    loadError.value = '空间编号无效，请从恋爱广场重新进入。'
    return
  }

  loading.value = true
  try {
    const { data } = await fetchPublicSpaceDetail(id)
    if (requestId !== detailRequestId) return
    if (!data?.success) {
      throw new Error(data?.message || '公开情侣空间加载失败')
    }
    if (!data.data) {
      throw new Error('这个公开空间暂时不可访问')
    }

    const detail = data.data
    space.value = {
      ...detail,
      members: Array.isArray(detail.members) ? detail.members : [],
      stories: Array.isArray(detail.stories) ? detail.stories : [],
      photos: Array.isArray(detail.photos) ? detail.photos : [],
      anniversaries: Array.isArray(detail.anniversaries) ? detail.anniversaries : [],
    }
  } catch (error) {
    if (requestId !== detailRequestId) return
    loadError.value = readSpaceErrorMessage(error, '公开情侣空间加载失败，请稍后重试')
  } finally {
    if (requestId === detailRequestId) {
      loading.value = false
    }
  }

  // 内容渲染完成后再还原滚动位置：从公开故事详情退回本页时停回原处。
  if (restoreScroll && restoreScrollY > 0 && !loadError.value) {
    await nextTick()
    cancelScrollRestore?.()
    cancelScrollRestore = restoreScrollPosition(restoreScrollY)
  }

  // 数据渲染（含滚动恢复）后重新判断分类是否已滚出视口：恢复到大段位置时吸顶组合要立刻出现。
  await nextTick()
  scheduleStickyCategorySync()
}

watch(
  () => route.params.spaceId,
  () => {
    // 首次进入（含从故事详情回退）时尝试恢复快照；切换到另一个空间则回到顶部。
    const pending = savedListView.value
    if (pending && pending.path === route.fullPath) {
      loadDetail({ restoreScroll: true, restoreScrollY: pending.scrollY, pageState: pending.data })
      // 快照只用于这一次恢复，避免同一记录内重复应用。
      savedListView.value = null
      return
    }
    loadDetail()
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' })
    }
  },
  { immediate: true },
)

onMounted(() => {
  // 分类是否滚出视口只取决于滚动位置：用被动监听 + rAF 合并测量，滚动时不开销额外布局。
  window.addEventListener('scroll', scheduleStickyCategorySync, { passive: true })
  window.addEventListener('resize', scheduleStickyCategorySync)
  scheduleStickyCategorySync()
})

onBeforeUnmount(() => {
  window.removeEventListener('scroll', scheduleStickyCategorySync)
  window.removeEventListener('resize', scheduleStickyCategorySync)
  if (stickySyncFrame) cancelAnimationFrame(stickySyncFrame)
  stickySyncFrame = 0
  cancelScrollRestore?.()
  cancelScrollRestore = null
})
</script>

<style scoped>
/*
 * 吸顶组合的出入场：淡入 + 4px 下滑，时长很短。
 * 分类面板在窄屏是绝对定位、桌面端只占栏内空间，过渡全程不改变栏高，
 * 不会推挤正文，也不会在滚动时闪烁。
 */
.sticky-category-enter-active,
.sticky-category-leave-active {
  transition: opacity 160ms ease, transform 160ms ease;
}

.sticky-category-enter-from,
.sticky-category-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

@media (prefers-reduced-motion: reduce) {
  .sticky-category-enter-active,
  .sticky-category-leave-active {
    transition: none;
  }
}
</style>
