-- Amour multi-user platform schema for SQLite 3.
-- 本文件只用于「新建数据库」的初始化，不适用于已有库升级；
-- 已有库升级请单独执行对应的增量迁移语句，不要把增量语句混进本脚本。
-- Fresh-install DDL only. No ALTER, DROP, INSERT, or FOREIGN KEY statements.
-- SQLite has no column COMMENT syntax; each field description is a SQL line comment.
-- Application services enforce relationships and update update_time on writes.

CREATE TABLE `user` (
    -- 用户主键ID
    `id` INTEGER PRIMARY KEY AUTOINCREMENT,
    -- 恋语ID，系统随机生成且对外展示，类似平台用户号
    `amour_id` TEXT NOT NULL,
    -- 登录用户名
    `username` TEXT NOT NULL,
    -- BCrypt加密密码，微信用户可为空
    `password` TEXT DEFAULT NULL,
    -- 用户展示昵称
    `display_name` TEXT NOT NULL DEFAULT '恋人',
    -- 用户头像URL
    `avatar` TEXT NOT NULL DEFAULT '',
    -- 微信小程序用户唯一标识
    `wechat_openid` TEXT DEFAULT NULL,
    -- 绑定邮箱，应用层统一 trim + 小写后写入；未绑定时为 NULL，不伪造邮箱
    `email` TEXT DEFAULT NULL,
    -- 用户名最近修改时间
    `username_update_time` TEXT DEFAULT NULL,
    -- 注册时间
    `create_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- 最后更新时间，由应用在更新时维护
    `update_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- 逻辑删除：0-未删除 1-已删除
    `is_deleted` INTEGER NOT NULL DEFAULT 0,
    -- 是否为平台管理员：0-否 1-是
    `is_platform_admin` INTEGER NOT NULL DEFAULT 0,
    UNIQUE (`amour_id`),
    UNIQUE (`username`),
    UNIQUE (`wechat_openid`)
);
CREATE INDEX `idx_user_deleted_admin` ON `user` (`is_deleted`, `is_platform_admin`);
-- 邮箱唯一索引：COLLATE NOCASE 让数据库层按忽略大小写查重，
-- 防止并发绑定写入重复邮箱；SQLite 唯一索引允许多个 NULL，未绑定邮箱的用户互不冲突。
CREATE UNIQUE INDEX `idx_user_email_unique` ON `user` (`email` COLLATE NOCASE);

CREATE TABLE `couple_space` (
    -- 情侣空间主键ID
    `id` INTEGER PRIMARY KEY AUTOINCREMENT,
    -- 情侣空间公开标识
    `space_code` TEXT NOT NULL UNIQUE,
    -- 情侣空间名称
    `space_name` TEXT NOT NULL DEFAULT '我们的故事',
    -- 情侣空间简介
    `description` TEXT NOT NULL DEFAULT '',
    -- 情侣空间封面图片URL
    `cover_image` TEXT NOT NULL DEFAULT '',
    -- 空间状态：0-等待绑定 1-正常 2-冻结 3-历史归档 4-删除等待期 5-已解绑（逻辑删除）
    -- 6-已销毁（创建者在另一半加入前主动销毁，等待管理员从留档恢复；数据不做物理删除）
    `status` INTEGER NOT NULL DEFAULT 0,
    -- 空间可见性：0-私密 1-公开到恋爱广场
    `visibility` INTEGER NOT NULL DEFAULT 0,
    -- 恋爱开始时间
    `love_start_time` TEXT DEFAULT NULL,
    -- 首次公开时间
    `public_at` TEXT DEFAULT NULL,
    -- 恋爱广场排序优先级：数字越大越靠前，0 表示未设置（按 public_at DESC、id DESC 排序）
    `plaza_sort_priority` INTEGER NOT NULL DEFAULT 0,
    -- 归档时间
    `archived_at` TEXT DEFAULT NULL,
    -- 永久删除等待期结束时间
    `delete_after` TEXT DEFAULT NULL,
    -- 完成解绑（逻辑删除）时间，status=5 时写入
    `deleted_at` TEXT DEFAULT NULL,
    -- 创建者在另一半加入前销毁空间的时间，status=6 时写入
    `destroyed_at` TEXT DEFAULT NULL,
    -- 空间创建者用户ID
    `created_by` INTEGER NOT NULL,
    -- 空间工作版本号：空间基础信息/主页配置保存成功后递增，用于审核并发校验
    `revision` INTEGER NOT NULL DEFAULT 0,
    -- 创建时间
    `create_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- 最后更新时间，由应用在更新时维护
    `update_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX `idx_couple_space_public` ON `couple_space` (`status`, `visibility`, `public_at`);
CREATE INDEX `idx_couple_space_creator_status` ON `couple_space` (`created_by`, `status`);

CREATE TABLE `couple_member` (
    -- 空间成员关系主键ID
    `id` INTEGER PRIMARY KEY AUTOINCREMENT,
    -- 情侣空间ID
    `space_id` INTEGER NOT NULL,
    -- 用户ID
    `user_id` INTEGER NOT NULL,
    -- 成员身份：1-空间发起人 2-另一半
    `member_role` INTEGER NOT NULL DEFAULT 2,
    -- 成员状态：0-邀请中 1-有效 2-暂停 3-已退出 4-已移除
    `status` INTEGER NOT NULL DEFAULT 0,
    -- 正式加入时间
    `joined_at` TEXT DEFAULT NULL,
    -- 退出或移除时间
    `left_at` TEXT DEFAULT NULL,
    -- 创建时间
    `create_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- 最后更新时间，由应用在更新时维护
    `update_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (`space_id`, `user_id`)
);
CREATE INDEX `idx_couple_member_user_status` ON `couple_member` (`user_id`, `status`);
CREATE INDEX `idx_couple_member_space_status` ON `couple_member` (`space_id`, `status`);

CREATE TABLE `couple_invitation` (
    -- 空间邀请主键ID
    `id` INTEGER PRIMARY KEY AUTOINCREMENT,
    -- 被邀请加入的空间ID
    `space_id` INTEGER NOT NULL,
    -- 邀请发起人用户ID
    `inviter_user_id` INTEGER NOT NULL,
    -- 指定受邀用户ID，为空表示持有邀请链接的账号可申请
    `invitee_user_id` INTEGER DEFAULT NULL,
    -- 邀请令牌SHA-256摘要，用于校验
    `token_hash` TEXT NOT NULL UNIQUE,
    -- 明文邀请令牌，用于空间成员在有效期内再次查看和复制邀请链接；旧数据可为空
    `token_value` TEXT DEFAULT NULL,
    -- 邀请状态：0-待接受 1-已接受 2-已撤销 3-已过期 4-已拒绝
    `status` INTEGER NOT NULL DEFAULT 0,
    -- 邀请过期时间
    `expires_at` TEXT NOT NULL,
    -- 接受邀请时间
    `accepted_at` TEXT DEFAULT NULL,
    -- 创建时间
    `create_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- 最后更新时间，由应用在更新时维护
    `update_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX `idx_couple_invitation_space_status` ON `couple_invitation` (`space_id`, `status`);
CREATE INDEX `idx_couple_invitation_invitee_status` ON `couple_invitation` (`invitee_user_id`, `status`);
CREATE INDEX `idx_couple_invitation_expiry` ON `couple_invitation` (`status`, `expires_at`);

CREATE TABLE `couple_space_restore_confirm` (
    -- 恢复确认主键ID
    `id` INTEGER PRIMARY KEY AUTOINCREMENT,
    -- 情侣空间ID
    `space_id` INTEGER NOT NULL,
    -- 确认恢复的用户ID
    `user_id` INTEGER NOT NULL,
    -- 首次确认时间
    `create_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- 最后确认时间，由应用在更新时维护
    `update_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (`space_id`, `user_id`)
);
CREATE INDEX `idx_couple_space_restore_confirm_space` ON `couple_space_restore_confirm` (`space_id`);

CREATE TABLE `couple_space_unbind_request` (
    -- 解绑申请主键ID
    `id` INTEGER PRIMARY KEY AUTOINCREMENT,
    -- 情侣空间ID
    `space_id` INTEGER NOT NULL,
    -- 解绑发起人用户ID，必须是空间当前有效成员
    `requester_user_id` INTEGER NOT NULL,
    -- 申请状态：0-待同意 1-已同意 2-已拒绝 3-已取消
    `status` INTEGER NOT NULL DEFAULT 0,
    -- 申请创建时间
    `create_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- 最后更新时间，由应用在更新时维护
    `update_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- 申请被处理（同意/拒绝/取消）的时间
    `resolved_at` TEXT DEFAULT NULL,
    -- 处理申请的成员用户ID；取消时为发起人本人
    `resolved_by_user_id` INTEGER DEFAULT NULL
);
CREATE INDEX `idx_couple_space_unbind_space_status` ON `couple_space_unbind_request` (`space_id`, `status`);
CREATE INDEX `idx_couple_space_unbind_requester_status` ON `couple_space_unbind_request` (`requester_user_id`, `status`);
-- 同一空间最多只能有一条待处理（status=0）解绑申请；历史申请保留可追溯。
CREATE UNIQUE INDEX `uk_couple_space_unbind_pending` ON `couple_space_unbind_request` (`space_id`) WHERE `status` = 0;

-- 情侣空间销毁留档。创建者在「另一半尚未加入」时销毁空间后写入完整快照，
-- 空间与全部关联业务数据保留在原表（不做物理删除），只有平台管理员可从本留档恢复。
-- 快照不保存密码、openid、邀请明文 token 等敏感字段。
CREATE TABLE `couple_space_archive` (
    -- 留档主键ID
    `id` INTEGER PRIMARY KEY AUTOINCREMENT,
    -- 被销毁的情侣空间ID
    `space_id` INTEGER NOT NULL,
    -- 同一空间的第几次销毁留档（恢复后再次销毁时递增）
    `archive_round` INTEGER NOT NULL DEFAULT 1,
    -- 销毁前的空间公开标识
    `space_code` TEXT NOT NULL DEFAULT '',
    -- 销毁前的空间名称（冗余保存，便于后台列表展示）
    `space_name` TEXT NOT NULL DEFAULT '',
    -- 销毁前的空间状态：当前只允许 0-等待绑定
    `status_before` INTEGER NOT NULL DEFAULT 0,
    -- 销毁前的空间可见性
    `visibility_before` INTEGER NOT NULL DEFAULT 0,
    -- 空间创建者用户ID
    `creator_user_id` INTEGER NOT NULL,
    -- 销毁操作者用户ID（只允许创建者本人）
    `destroyed_by` INTEGER NOT NULL,
    -- 销毁时间
    `destroyed_at` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- 快照结构版本，便于后续兼容升级
    `snapshot_version` INTEGER NOT NULL DEFAULT 1,
    -- 完整快照 JSON：空间、成员、配置、故事/章节/图片、相册/照片、纪念日、留言/回复、审核与已发布版本
    `snapshot_json` TEXT NOT NULL DEFAULT '',
    -- 快照中的成员数量
    `member_count` INTEGER NOT NULL DEFAULT 0,
    -- 快照中的故事数量
    `story_count` INTEGER NOT NULL DEFAULT 0,
    -- 快照中的照片数量
    `photo_count` INTEGER NOT NULL DEFAULT 0,
    -- 快照中的留言数量
    `message_count` INTEGER NOT NULL DEFAULT 0,
    -- 快照中的纪念日数量
    `anniversary_count` INTEGER NOT NULL DEFAULT 0,
    -- 快照中保留的图片资源引用数量；留档不会触发对象存储物理删除
    `file_resource_count` INTEGER NOT NULL DEFAULT 0,
    -- 管理员从本留档恢复的时间；为空表示尚未恢复
    `restored_at` TEXT DEFAULT NULL,
    -- 执行恢复的管理员用户ID
    `restored_by` INTEGER DEFAULT NULL,
    -- 创建时间
    `create_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- 最后更新时间，由应用在更新时维护
    `update_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX `idx_couple_space_archive_space_round` ON `couple_space_archive` (`space_id`, `archive_round`);
CREATE INDEX `idx_couple_space_archive_restored_time` ON `couple_space_archive` (`restored_at`, `destroyed_at`);
CREATE INDEX `idx_couple_space_archive_destroyed_time` ON `couple_space_archive` (`destroyed_at`);

CREATE TABLE `platform_config` (
    -- 平台配置主键ID
    `id` INTEGER PRIMARY KEY AUTOINCREMENT,
    -- 平台配置唯一键
    `config_key` TEXT NOT NULL UNIQUE,
    -- 平台配置名称
    `config_name` TEXT NOT NULL,
    -- 平台配置值
    `config_value` TEXT NOT NULL,
    -- 值类型：text-文本 image-图片 number-数字 json-JSON
    `value_type` TEXT NOT NULL DEFAULT 'text',
    -- 后台显示顺序
    `sort_order` INTEGER NOT NULL DEFAULT 0,
    -- 配置备注
    `remark` TEXT NOT NULL DEFAULT '',
    -- 创建时间
    `create_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- 最后更新时间，由应用在更新时维护
    `update_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE `couple_space_config` (
    -- 空间配置主键ID
    `id` INTEGER PRIMARY KEY AUTOINCREMENT,
    -- 情侣空间ID
    `space_id` INTEGER NOT NULL,
    -- 空间配置键
    `config_key` TEXT NOT NULL,
    -- 空间配置值
    `config_value` TEXT NOT NULL,
    -- 值类型：text-文本 datetime-日期时间 image-图片 json-JSON
    `value_type` TEXT NOT NULL DEFAULT 'text',
    -- 首次创建配置的用户ID
    `created_by` INTEGER NOT NULL,
    -- 配置工作版本号，每次保存成功后递增
    `revision` INTEGER NOT NULL DEFAULT 0,
    -- 创建时间
    `create_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- 最后更新时间，由应用在更新时维护
    `update_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (`space_id`, `config_key`)
);
CREATE INDEX `idx_couple_space_config_creator` ON `couple_space_config` (`created_by`);

CREATE TABLE `story_chapter` (
    -- 故事章节主键ID
    `id` INTEGER PRIMARY KEY AUTOINCREMENT,
    -- 情侣空间ID
    `space_id` INTEGER NOT NULL,
    -- 章节名称
    `name` TEXT NOT NULL,
    -- 章节排列顺序
    `sort_order` INTEGER NOT NULL DEFAULT 0,
    -- 是否在情侣空间中显示：1-显示 0-隐藏
    `is_visible` INTEGER NOT NULL DEFAULT 1,
    -- 创建者用户ID
    `created_by` INTEGER NOT NULL,
    -- 创建时间
    `create_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- 最后更新时间，由应用在更新时维护
    `update_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (`space_id`, `name`)
);
CREATE INDEX `idx_story_chapter_space_sort` ON `story_chapter` (`space_id`, `is_visible`, `sort_order`);
CREATE INDEX `idx_story_chapter_creator` ON `story_chapter` (`created_by`);

CREATE TABLE `story_node` (
    -- 故事节点主键ID
    `id` INTEGER PRIMARY KEY AUTOINCREMENT,
    -- 情侣空间ID
    `space_id` INTEGER NOT NULL,
    -- 所属故事章节ID
    `chapter_id` INTEGER NOT NULL,
    -- 故事标题
    `title` TEXT NOT NULL,
    -- 故事摘要
    `summary` TEXT NOT NULL DEFAULT '',
    -- 故事正文
    `content` TEXT NOT NULL,
    -- 事件发生时间
    `happened_time` TEXT NOT NULL,
    -- 时间展示精度：1-展示日期和时间 0-仅展示日期
    `show_time` INTEGER NOT NULL DEFAULT 1,
    -- 发生地点
    `location` TEXT NOT NULL DEFAULT '',
    -- 封面图片URL
    `cover_image` TEXT NOT NULL DEFAULT '',
    -- 标签名称
    `tag_label` TEXT NOT NULL DEFAULT '',
    -- 同章节内排序值
    `sort_order` INTEGER NOT NULL DEFAULT 0,
    -- 跨章节的全局排序值（全部故事视图使用，与章节内排序互不影响）
    `global_sort_order` INTEGER NOT NULL DEFAULT 0,
    -- 是否为里程碑：1-是 0-否
    `is_milestone` INTEGER NOT NULL DEFAULT 0,
    -- 可见性：0-仅空间成员 1-公开到恋爱广场 2-隐藏
    `visibility` INTEGER NOT NULL DEFAULT 0,
    -- 逻辑删除：0-未删除 1-已删除
    `is_deleted` INTEGER NOT NULL DEFAULT 0,
    -- 创建者用户ID
    `created_by` INTEGER NOT NULL,
    -- 最后修改者用户ID
    `updated_by` INTEGER DEFAULT NULL,
    -- 内容工作版本号，每次保存成功后递增，用于审核并发校验
    `revision` INTEGER NOT NULL DEFAULT 0,
    -- 创建时间
    `create_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- 最后更新时间，由应用在更新时维护
    `update_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX `idx_story_node_space_chapter_sort` ON `story_node` (`space_id`, `chapter_id`, `is_deleted`, `sort_order`);
CREATE INDEX `idx_story_node_space_global_sort` ON `story_node` (`space_id`, `is_deleted`, `global_sort_order`);
CREATE INDEX `idx_story_node_space_visibility` ON `story_node` (`space_id`, `visibility`, `is_deleted`);
CREATE INDEX `idx_story_node_space_happened` ON `story_node` (`space_id`, `happened_time`);
CREATE INDEX `idx_story_node_creator` ON `story_node` (`created_by`);

CREATE TABLE `story_node_image` (
    -- 故事节点图片主键ID
    `id` INTEGER PRIMARY KEY AUTOINCREMENT,
    -- 情侣空间ID
    `space_id` INTEGER NOT NULL,
    -- 故事节点ID
    `node_id` INTEGER NOT NULL,
    -- 图片URL
    `url` TEXT NOT NULL,
    -- 图片描述
    `alt_text` TEXT NOT NULL DEFAULT '',
    -- 节点内图片排序值
    `sort_order` INTEGER NOT NULL DEFAULT 0,
    -- 上传者用户ID
    `created_by` INTEGER NOT NULL,
    -- 上传时间
    `create_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX `idx_story_node_image_space_node_sort` ON `story_node_image` (`space_id`, `node_id`, `sort_order`);
CREATE INDEX `idx_story_node_image_creator` ON `story_node_image` (`created_by`);

CREATE TABLE `photo_category` (
    -- 相册分类主键ID
    `id` INTEGER PRIMARY KEY AUTOINCREMENT,
    -- 情侣空间ID
    `space_id` INTEGER NOT NULL,
    -- 分类名称
    `category_name` TEXT NOT NULL,
    -- 分类排序值
    `sort_order` INTEGER NOT NULL DEFAULT 0,
    -- 是否启用：1-启用 0-停用
    `is_enabled` INTEGER NOT NULL DEFAULT 1,
    -- 分类备注
    `remark` TEXT NOT NULL DEFAULT '',
    -- 创建者用户ID
    `created_by` INTEGER NOT NULL,
    -- 创建时间
    `create_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- 最后更新时间，由应用在更新时维护
    `update_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (`space_id`, `category_name`)
);
CREATE INDEX `idx_photo_category_space_enabled_sort` ON `photo_category` (`space_id`, `is_enabled`, `sort_order`);
CREATE INDEX `idx_photo_category_creator` ON `photo_category` (`created_by`);

CREATE TABLE `photo` (
    -- 照片主键ID
    `id` INTEGER PRIMARY KEY AUTOINCREMENT,
    -- 情侣空间ID
    `space_id` INTEGER NOT NULL,
    -- 相册分类ID
    `photo_category_id` INTEGER NOT NULL,
    -- 照片标题
    `title` TEXT NOT NULL DEFAULT '',
    -- 照片描述
    `description` TEXT NOT NULL DEFAULT '',
    -- 照片URL
    `url` TEXT NOT NULL,
    -- 照片拍摄时间
    `taken_time` TEXT DEFAULT NULL,
    -- 时间展示精度：1-展示日期和时间 0-仅展示日期
    `show_time` INTEGER NOT NULL DEFAULT 1,
    -- 拍摄地点
    `location` TEXT NOT NULL DEFAULT '',
    -- 分类内排序值
    `sort_order` INTEGER NOT NULL DEFAULT 0,
    -- 跨分类的全局排序值（全部照片视图使用，与分类内排序互不影响）
    `global_sort_order` INTEGER NOT NULL DEFAULT 0,
    -- 是否为空间封面候选照片：1-是 0-否
    `is_cover` INTEGER NOT NULL DEFAULT 0,
    -- 可见性：0-仅空间成员 1-公开到恋爱广场 2-隐藏
    `visibility` INTEGER NOT NULL DEFAULT 0,
    -- 逻辑删除：0-未删除 1-已删除
    `is_deleted` INTEGER NOT NULL DEFAULT 0,
    -- 上传者用户ID
    `created_by` INTEGER NOT NULL,
    -- 最后修改者用户ID
    `updated_by` INTEGER DEFAULT NULL,
    -- 内容工作版本号，每次保存成功后递增，用于审核并发校验
    `revision` INTEGER NOT NULL DEFAULT 0,
    -- 上传时间
    `create_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- 最后更新时间，由应用在更新时维护
    `update_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX `idx_photo_space_list` ON `photo` (`space_id`, `is_deleted`, `visibility`, `sort_order`, `taken_time`);
CREATE INDEX `idx_photo_space_global_sort` ON `photo` (`space_id`, `is_deleted`, `global_sort_order`);
CREATE INDEX `idx_photo_space_category` ON `photo` (`space_id`, `photo_category_id`);
CREATE INDEX `idx_photo_creator` ON `photo` (`created_by`);

CREATE TABLE `photo_image` (
    -- 相册图片主键ID
    `id` INTEGER PRIMARY KEY AUTOINCREMENT,
    -- 所属相册笔记ID（photo.id）
    `photo_id` INTEGER NOT NULL,
    -- 情侣空间ID：由服务端从笔记行写入，绝不接受客户端传值
    `space_id` INTEGER NOT NULL,
    -- 图片URL
    `url` TEXT NOT NULL,
    -- 笔记内图片排序值，0 即封面
    `sort_order` INTEGER NOT NULL DEFAULT 0,
    -- 创建时间
    `create_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- 最后更新时间
    `update_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX `idx_photo_image_photo_sort` ON `photo_image` (`photo_id`, `sort_order`);
CREATE INDEX `idx_photo_image_space` ON `photo_image` (`space_id`);

CREATE TABLE `anniversary` (
    -- 纪念日主键ID
    `id` INTEGER PRIMARY KEY AUTOINCREMENT,
    -- 情侣空间ID
    `space_id` INTEGER NOT NULL,
    -- 纪念日名称
    `title` TEXT NOT NULL,
    -- 纪念日描述
    `description` TEXT NOT NULL DEFAULT '',
    -- 纪念日期，建议使用YYYY-MM-DD
    `anniversary_date` TEXT NOT NULL,
    -- 重复类型：0-不重复 1-每年重复
    `repeat_type` INTEGER NOT NULL DEFAULT 1,
    -- 分类：love/birthday/journey/memory/milestone/other
    `category` TEXT NOT NULL DEFAULT 'other',
    -- 纪念地点
    `location` TEXT NOT NULL DEFAULT '',
    -- 排序值
    `sort_order` INTEGER NOT NULL DEFAULT 0,
    -- 可见性：0-仅空间成员 1-公开到恋爱广场 2-隐藏
    `visibility` INTEGER NOT NULL DEFAULT 0,
    -- 逻辑删除：0-未删除 1-已删除
    `is_deleted` INTEGER NOT NULL DEFAULT 0,
    -- 创建者用户ID
    `created_by` INTEGER NOT NULL,
    -- 最后修改者用户ID
    `updated_by` INTEGER DEFAULT NULL,
    -- 内容工作版本号，每次保存成功后递增，用于审核并发校验
    `revision` INTEGER NOT NULL DEFAULT 0,
    -- 创建时间
    `create_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- 最后更新时间，由应用在更新时维护
    `update_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX `idx_anniversary_space_list` ON `anniversary` (`space_id`, `is_deleted`, `visibility`, `anniversary_date`, `sort_order`);
CREATE INDEX `idx_anniversary_space_category` ON `anniversary` (`space_id`, `category`, `is_deleted`);
CREATE INDEX `idx_anniversary_creator` ON `anniversary` (`created_by`);

CREATE TABLE `message` (
    -- 私密留言主键ID
    `id` INTEGER PRIMARY KEY AUTOINCREMENT,
    -- 情侣空间ID
    `space_id` INTEGER NOT NULL,
    -- 留言发布用户ID
    `user_id` INTEGER NOT NULL,
    -- 私密留言内容
    `content` TEXT NOT NULL,
    -- 逻辑删除：0-未删除 1-已删除
    `is_deleted` INTEGER NOT NULL DEFAULT 0,
    -- 留言时间
    `create_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- 最后更新时间，由应用在更新时维护
    `update_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX `idx_message_space_time` ON `message` (`space_id`, `is_deleted`, `create_time`);
CREATE INDEX `idx_message_user_time` ON `message` (`user_id`, `create_time`);

CREATE TABLE `message_reply` (
    -- 私密留言回复主键ID
    `id` INTEGER PRIMARY KEY AUTOINCREMENT,
    -- 情侣空间ID
    `space_id` INTEGER NOT NULL,
    -- 所属留言ID
    `message_id` INTEGER NOT NULL,
    -- 父回复ID，为空表示直接回复留言
    `parent_reply_id` INTEGER DEFAULT NULL,
    -- 回复发布用户ID
    `from_user_id` INTEGER NOT NULL,
    -- 被回复用户ID
    `to_user_id` INTEGER NOT NULL,
    -- 回复内容
    `content` TEXT NOT NULL,
    -- 逻辑删除：0-未删除 1-已删除
    `is_deleted` INTEGER NOT NULL DEFAULT 0,
    -- 回复时间
    `create_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- 最后更新时间，由应用在更新时维护
    `update_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX `idx_message_reply_space_message_time` ON `message_reply` (`space_id`, `message_id`, `create_time`);
CREATE INDEX `idx_message_reply_parent` ON `message_reply` (`parent_reply_id`);
CREATE INDEX `idx_message_reply_from_user` ON `message_reply` (`from_user_id`);

-- 情侣空间公开审核提交。一次保存可以包含多个审核项。
-- PENDING 时 pending_flag=1；唯一索引保证同一空间最多只有一条待审核提交（其它状态为 NULL）。
CREATE TABLE `space_review_submission` (
    -- 审核提交主键ID
    `id` INTEGER PRIMARY KEY AUTOINCREMENT,
    -- 情侣空间ID
    `space_id` INTEGER NOT NULL,
    -- 提交人用户ID
    `submitted_by` INTEGER NOT NULL,
    -- 审核状态：PENDING/APPROVED/REJECTED/WITHDRAWN/SUPERSEDED
    `status` TEXT NOT NULL DEFAULT 'PENDING',
    -- 审核类型：FIRST_PUBLISH/CONTENT_UPDATE/REPUBLISH
    `review_type` TEXT NOT NULL DEFAULT 'CONTENT_UPDATE',
    -- 提交时的工作版本号
    `base_revision` INTEGER NOT NULL DEFAULT 0,
    -- 待审核标记：PENDING=1，其它状态为 NULL
    `pending_flag` INTEGER DEFAULT NULL,
    -- 变更摘要
    `change_summary` TEXT NOT NULL DEFAULT '',
    -- 处理管理员用户ID
    `handled_by` INTEGER DEFAULT NULL,
    -- 处理时间
    `handled_at` TEXT DEFAULT NULL,
    -- 驳回原因，会展示给空间成员
    `reject_reason` TEXT NOT NULL DEFAULT '',
    -- 提交时间
    `create_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- 最后更新时间
    `update_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX `uk_space_review_submission_pending` ON `space_review_submission` (`space_id`, `pending_flag`);
CREATE INDEX `idx_space_review_submission_status_time` ON `space_review_submission` (`status`, `create_time`);
CREATE INDEX `idx_space_review_submission_space_time` ON `space_review_submission` (`space_id`, `create_time`);

-- 审核项：SPACE/HOME_CONFIG 的 item_id 固定为 0，内容项为对应表主键。
CREATE TABLE `space_review_item` (
    -- 审核项主键ID
    `id` INTEGER PRIMARY KEY AUTOINCREMENT,
    -- 所属审核提交ID
    `submission_id` INTEGER NOT NULL,
    -- 情侣空间ID
    `space_id` INTEGER NOT NULL,
    -- 审核项类型：SPACE/HOME_CONFIG/STORY/PHOTO/ANNIVERSARY
    `item_type` TEXT NOT NULL,
    -- 目标内容ID；空间级审核项为 0
    `item_id` INTEGER NOT NULL DEFAULT 0,
    -- 动作：FIRST_PUBLISH/CREATE/UPDATE/REPUBLISH
    `action` TEXT NOT NULL DEFAULT 'CREATE',
    -- 生成快照时的工作版本号
    `base_revision` INTEGER NOT NULL DEFAULT 0,
    -- 完整公开快照 JSON
    `snapshot_json` TEXT NOT NULL DEFAULT '',
    -- 审核项状态：PENDING/APPROVED/REJECTED/WITHDRAWN/SUPERSEDED
    `item_status` TEXT NOT NULL DEFAULT 'PENDING',
    -- 项级驳回原因，只对该审核项生效
    `reject_reason` TEXT NOT NULL DEFAULT '',
    -- 处理该审核项的管理员用户ID
    `handled_by` INTEGER DEFAULT NULL,
    -- 项级处理时间
    `handled_at` TEXT DEFAULT NULL,
    -- 创建时间
    `create_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- 最后更新时间
    `update_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX `uk_space_review_item_target` ON `space_review_item` (`submission_id`, `item_type`, `item_id`);
CREATE INDEX `idx_space_review_item_space_status` ON `space_review_item` (`space_id`, `item_status`);
CREATE INDEX `idx_space_review_item_submission` ON `space_review_item` (`submission_id`);

-- 已审核并已发布的公开快照，恋爱广场唯一读取来源。
CREATE TABLE `space_published_item` (
    -- 已发布快照主键ID
    `id` INTEGER PRIMARY KEY AUTOINCREMENT,
    -- 情侣空间ID
    `space_id` INTEGER NOT NULL,
    -- 快照类型：SPACE/HOME_CONFIG/STORY/PHOTO/ANNIVERSARY
    `item_type` TEXT NOT NULL,
    -- 目标内容ID；空间级快照为 0
    `item_id` INTEGER NOT NULL DEFAULT 0,
    -- 发布时的工作版本号
    `revision` INTEGER NOT NULL DEFAULT 0,
    -- 完整公开快照 JSON
    `snapshot_json` TEXT NOT NULL DEFAULT '',
    -- 发布状态：1-已发布（广场可见） 0-已下架
    `publish_status` INTEGER NOT NULL DEFAULT 1,
    -- 最近一次发布时间
    `published_at` TEXT DEFAULT NULL,
    -- 下架时间
    `unpublished_at` TEXT DEFAULT NULL,
    -- 下架原因
    `unpublish_reason` TEXT NOT NULL DEFAULT '',
    -- 创建时间
    `create_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- 最后更新时间
    `update_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX `uk_space_published_item_target` ON `space_published_item` (`space_id`, `item_type`, `item_id`);
CREATE INDEX `idx_space_published_item_space_status` ON `space_published_item` (`space_id`, `publish_status`);

-- 后台管理操作审计。只记录元数据，不记录内容正文、密码、openid 或邀请明文 token。
CREATE TABLE `admin_audit_log` (
    -- 审计主键ID
    `id` INTEGER PRIMARY KEY AUTOINCREMENT,
    -- 操作管理员用户ID
    `admin_user_id` INTEGER NOT NULL,
    -- 动作标识，例如 SPACE_REVIEW_APPROVE / CONTENT_VISIBILITY / SPACE_RESTORE
    `action` TEXT NOT NULL,
    -- 目标类型：space/content/user/dict/admin
    `target_type` TEXT NOT NULL DEFAULT '',
    -- 目标空间ID
    `target_space_id` INTEGER DEFAULT NULL,
    -- 目标内容类型：story/photo/anniversary/message/space
    `target_content_type` TEXT DEFAULT NULL,
    -- 目标内容ID
    `target_content_id` INTEGER DEFAULT NULL,
    -- 目标用户ID
    `target_user_id` INTEGER DEFAULT NULL,
    -- 目标空间审核提交ID
    `target_review_id` INTEGER DEFAULT NULL,
    -- 操作原因
    `reason` TEXT NOT NULL DEFAULT '',
    -- 执行结果：SUCCESS/FAILURE
    `result` TEXT NOT NULL DEFAULT 'SUCCESS',
    -- 状态摘要，不包含正文
    `detail` TEXT NOT NULL DEFAULT '',
    -- 操作时间
    `create_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX `idx_admin_audit_action_time` ON `admin_audit_log` (`action`, `create_time`);
CREATE INDEX `idx_admin_audit_space_time` ON `admin_audit_log` (`target_space_id`, `create_time`);
CREATE INDEX `idx_admin_audit_admin_time` ON `admin_audit_log` (`admin_user_id`, `create_time`);

-- 用户侧有效页面浏览事件，用于工作台真实 PV/UV 统计。
-- 只保存统计日期、页面标识、去重访客键、登录用户内部 ID 与访问渠道，
-- 不保存完整 URL、referer、IP 或 openid。
CREATE TABLE `page_view_event` (
    -- 事件主键ID
    `id` INTEGER PRIMARY KEY AUTOINCREMENT,
    -- 客户端幂等键（UUID），短时重复提交只计一次
    `event_id` TEXT NOT NULL,
    -- 统计日期 yyyy-MM-dd（Asia/Shanghai）
    `view_date` TEXT NOT NULL,
    -- 页面标识白名单：home/plaza/story_detail 等
    `page_key` TEXT NOT NULL,
    -- 访客去重键：SHA-256(u:用户ID) 或 SHA-256(g:游客随机ID)
    `visitor_key` TEXT NOT NULL,
    -- 登录用户内部ID，游客为空
    `user_id` INTEGER DEFAULT NULL,
    -- 访问渠道（客户端类型）：web / miniprogram。仅用于统计，不作为权限依据。
    -- 默认 web：旧版网页端上报与历史数据都按 Web 兼容。
    `client_type` TEXT NOT NULL DEFAULT 'web',
    -- 服务端接收时间
    `create_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX `uk_page_view_event_id` ON `page_view_event` (`event_id`);
CREATE INDEX `idx_page_view_date_client_visitor` ON `page_view_event` (`view_date`, `client_type`, `visitor_key`);
CREATE INDEX `idx_page_view_date_client_page` ON `page_view_event` (`view_date`, `client_type`, `page_key`);

-- 后台管理员由 user.is_platform_admin 标识，不建角色/权限表；

-- 全量 HTTP 请求的操作日志（Web / 小程序）。与仅记录管理员动作的 admin_audit_log 分开，
-- 用于接口排障与按用户、客户端、traceId、时间追溯；不作为登录或权限判断依据。
-- 参数和响应只存脱敏、截断后的文本；上传只存元数据；禁止写入真实令牌、密码、验证码、openid。
CREATE TABLE `request_operation_log` (
    -- 请求日志主键ID
    `id` INTEGER PRIMARY KEY AUTOINCREMENT,
    -- 端到端链路ID，复用 TraceIdFilter/TraceContext 的 MDC traceId，不另行生成
    `trace_id` TEXT NOT NULL,
    -- 请求端来源（X-Client-Type 白名单）：web / miniprogram / unknown（缺省或非法）
    -- 直接来自客户端请求头，仅作观察维度，不可用于鉴权
    `client_type` TEXT NOT NULL DEFAULT 'unknown',
    -- HTTP 方法：GET/POST 等，未知时为 UNKNOWN
    `http_method` TEXT NOT NULL DEFAULT 'UNKNOWN',
    -- 应用内请求路径（不含域名和查询串），仅保留安全字符
    `request_path` TEXT NOT NULL DEFAULT '',
    -- HTTP 响应状态码
    `http_status` INTEGER NOT NULL DEFAULT 0,
    -- 业务响应错误码（JSON errorCode），成功或非业务响应为空字符串
    `business_error_code` TEXT NOT NULL DEFAULT '',
    -- 登录用户内部ID（包括管理员），匿名、认证失败或无法解析时为空。不存 token 或 openid。
    `user_id` INTEGER DEFAULT NULL,
    -- 请求输入摘要：脱敏并截断的 JSON；表单/上传只存标量参数与文件元数据，未知或超限只存说明
    `request_body` TEXT NOT NULL DEFAULT '',
    -- 响应输出摘要：脱敏并截断的文本，非文本或超限只存说明；不存原始二进制
    `response_body` TEXT NOT NULL DEFAULT '',
    -- 真实客户端来源 IP：只信任 loopback 或显式配置的代理来源的转发头；直连取 remoteAddr
    `client_ip` TEXT NOT NULL DEFAULT '',
    -- 服务端耗时（毫秒），从请求进入日志过滤器到业务写出完毕（不包含日志落库耗时）
    `duration_ms` INTEGER NOT NULL DEFAULT 0,
    -- 异常摘要：仅异常类名及脱敏后的有限消息，不存堆栈和敏感数据
    `exception_summary` TEXT NOT NULL DEFAULT '',
    -- 记录成功写入时的服务端时间（Asia/Shanghai）
    `create_time` TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- 时间线分页、按端筛选；覆盖 idx_request_operation_log_client_time
CREATE INDEX `idx_request_operation_log_time` ON `request_operation_log` (`create_time` DESC, `id` DESC);
-- 按用户追溯，配合时间范围查询
CREATE INDEX `idx_request_operation_log_user_time` ON `request_operation_log` (`user_id`, `create_time` DESC);
-- 关联同一条前端/后端链路
CREATE INDEX `idx_request_operation_log_trace` ON `request_operation_log` (`trace_id`);
-- 缓慢/失败接口分析：先筛选状态或业务错误码，再按时间排序
CREATE INDEX `idx_request_operation_log_status_time` ON `request_operation_log` (`http_status`, `create_time` DESC);
CREATE INDEX `idx_request_operation_log_error_time` ON `request_operation_log` (`business_error_code`, `create_time` DESC);
-- 分客户端查看一段时间内的请求
CREATE INDEX `idx_request_operation_log_client_time` ON `request_operation_log` (`client_type`, `create_time` DESC);
