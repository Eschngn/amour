package com.chengliuxiang.amour.web.model.vo.space;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.LocalDateTime;

/**
 * 情侣空间首页数据。
 *
 * <p>空间名、简介、恋爱开始时间以 couple_space 为唯一事实来源；
 * 双方显示名与首页主视觉照片读取 couple_space_config（按 space_id 隔离），
 * 未显式配置时回退到空间成员的个人资料或平台默认图。
 * 双方头像固定使用空间成员的个人资料头像，不再读取空间独立头像配置。</p>
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class SpaceHomeVO {

    private Long spaceId;

    private String spaceName;

    private String description;

    private LocalDateTime loveStartTime;

    private Integer status;

    private String boyName;

    private String girlName;

    private String boyAvatar;

    private String girlAvatar;

    private String heroPhoto1;

    private String heroPhoto2;

    /**
     * 空间封面照片：设置后显示在空间首页头图与恋爱广场卡片上，
     * 为空表示尚未设置，前端回退到默认封面样式。
     */
    private String coverImage;

    /**
     * 服务端解析出的实际展示值来源：
     * 头像来源固定为 member-成员资料 / placeholder-前端占位样式。
     * 前端据此区分真实上传内容与默认占位，避免把示例图误认为用户内容。
     */
    private String boyNameSource;

    private String girlNameSource;

    private String boyAvatarSource;

    private String girlAvatarSource;

    /**
     * 首页主视觉照片来源：config-空间配置 platform-管理员默认资源 placeholder-尚未上传。
     */
    private String heroPhoto1Source;

    private String heroPhoto2Source;

    /**
     * 当前登录用户是否可以编辑该空间首页。
     */
    private Boolean canEdit;

    /**
     * 本次保存是否进入公开审核。
     */
    private Boolean reviewPending;

    /**
     * 本次保存后工作数据是否已恢复为当前公开版本（未产生新的审核项）。
     */
    private Boolean reviewRestored;

    /**
     * 保存后的审核提示：已保存 / 等待审核 / 广场仍展示旧版本。
     */
    private String reviewMessage;
}
