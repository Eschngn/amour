package com.chengliuxiang.amour.common.constant;

/**
 * 后台审计动作与目标类型。
 *
 * <p>审计只记录操作元数据，不记录内容正文、密码、openid 或邀请明文 token。</p>
 */
public final class AdminAuditConstants {

    public static final String TARGET_SPACE = "space";
    public static final String TARGET_CONTENT = "content";
    public static final String TARGET_USER = "user";
    public static final String TARGET_DICT = "dict";
    public static final String TARGET_ADMIN = "admin";

    public static final String ACTION_SPACE_VIEW = "SPACE_VIEW";
    public static final String ACTION_SPACE_DETAIL_VIEW = "SPACE_DETAIL_VIEW";
    public static final String ACTION_SPACE_RESTORE = "SPACE_RESTORE";
    public static final String ACTION_SPACE_SET_PRIVATE = "SPACE_SET_PRIVATE";
    /** 创建者在另一半加入前销毁空间（用户侧写留档，不经过后台权限）。 */
    public static final String ACTION_SPACE_DESTROY = "SPACE_DESTROY";
    /** 后台查看已销毁空间留档。 */
    public static final String ACTION_SPACE_ARCHIVE_VIEW = "SPACE_ARCHIVE_VIEW";
    /** 后台从销毁留档恢复空间。 */
    public static final String ACTION_SPACE_ARCHIVE_RESTORE = "SPACE_ARCHIVE_RESTORE";
    /** 后台调整恋爱广场排序优先级。 */
    public static final String ACTION_SPACE_PLAZA_ORDER_UPDATE = "SPACE_PLAZA_ORDER_UPDATE";
    /** 后台恢复恋爱广场默认排序。 */
    public static final String ACTION_SPACE_PLAZA_ORDER_RESET = "SPACE_PLAZA_ORDER_RESET";
    /** 后台调整恋爱广场模块总开关。 */
    public static final String ACTION_PLAZA_SWITCH_UPDATE = "PLAZA_SWITCH_UPDATE";

    public static final String ACTION_CONTENT_VIEW = "CONTENT_VIEW";
    public static final String ACTION_CONTENT_VISIBILITY = "CONTENT_VISIBILITY";
    public static final String ACTION_CONTENT_DELETE = "CONTENT_DELETE";

    public static final String ACTION_SPACE_REVIEW_VIEW = "SPACE_REVIEW_VIEW";
    public static final String ACTION_SPACE_REVIEW_APPROVE = "SPACE_REVIEW_APPROVE";
    /** 仅通过某个待审核项，不影响同一提交中的其他项。 */
    public static final String ACTION_SPACE_REVIEW_APPROVE_ITEM = "SPACE_REVIEW_APPROVE_ITEM";
    /** 驳回整个待审核提交。 */
    public static final String ACTION_SPACE_REVIEW_REJECT = "SPACE_REVIEW_REJECT";
    /** 仅驳回某个待审核项，不影响同一提交中的其他项。 */
    public static final String ACTION_SPACE_REVIEW_REJECT_ITEM = "SPACE_REVIEW_REJECT_ITEM";
    public static final String ACTION_SPACE_REVIEW_WITHDRAW = "SPACE_REVIEW_WITHDRAW";
    /** 暂停整个空间公开。 */
    public static final String ACTION_SPACE_REVIEW_UNPUBLISH = "SPACE_REVIEW_UNPUBLISH";
    /** 仅下架某条已公开内容。 */
    public static final String ACTION_SPACE_REVIEW_UNPUBLISH_CONTENT = "SPACE_REVIEW_UNPUBLISH_CONTENT";

    public static final String ACTION_USER_DISABLE = "USER_DISABLE";
    public static final String ACTION_USER_UPDATE = "USER_UPDATE";

    public static final String ACTION_DICT_WRITE = "DICT_WRITE";
    public static final String ACTION_ADMIN_PERMISSION_CHANGE = "ADMIN_PERMISSION_CHANGE";

    public static final String RESULT_SUCCESS = "SUCCESS";
    public static final String RESULT_FAILURE = "FAILURE";

    private AdminAuditConstants() {
    }
}
