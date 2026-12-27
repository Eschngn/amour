package com.chengliuxiang.amour.common.enums;


import com.chengliuxiang.amour.common.exception.BaseExceptionInterface;
import lombok.AllArgsConstructor;
import lombok.Getter;

/**
 * @author Wilson
 * @Description: TODO
 * @date 2024/9/19 11:58
 */
@Getter
@AllArgsConstructor
public enum ResponseCodeEnum implements BaseExceptionInterface {
    // ----------- 通用异常状态码 -----------
    SYSTEM_ERROR("10000", "出错啦，后台小哥正在努力修复中..."),

    // ----------- 业务异常状态码 -----------
    PARAM_NOT_VALID("10001", "参数错误"),
    LOGIN_FAIL("20000", "登录失败"),
    USERNAME_OR_PWD_ERROR("20001", "用户名或密码错误"),
    UNAUTHORIZED("20002", "无访问权限，请先登录！"),
    STORY_NOT_EXIST("20003","故事节点不存在"),
    CHAPTER_NOT_EXIST("20004","章节不存在"),
    FILE_UPLOAD_FAILED("20005", "文件上传失败！"),
    MESSAGE_NOT_EXIST("20006", "留言不存在或已被删除"),
    MESSAGE_REPLY_NOT_EXIST("20007", "回复不存在或已被删除"),
    LOGIN_CHALLENGE_INVALID("20008", "登录验证已失效，请重新登录"),
    DICT_TYPE_NOT_EXIST("20009", "字典类型不存在或已删除"),
    DICT_ITEM_NOT_EXIST("20010", "字典项不存在或已删除"),
    DICT_TYPE_DUPLICATE("20011", "字典类型编码已存在"),
    DICT_ITEM_DUPLICATE("20012", "同一字典下的字典值已存在"),
    SITE_CONFIG_NOT_EXIST("20013", "配置不存在或已被删除"),
    SITE_CONFIG_DUPLICATE("20014", "配置键已存在"),
    USER_NOT_EXIST("20015", "用户不存在或已被删除"),
    USERNAME_ALREADY_EXISTS("20016", "该用户名已被使用"),
    CURRENT_PASSWORD_ERROR("20017", "当前密码不正确"),
    NEW_PASSWORD_SAME("20018", "新密码不能与当前密码相同"),
    AVATAR_FORMAT_INVALID("20019", "头像仅支持 JPG、PNG、WebP 或 GIF，且不能超过 5MB"),
    NEW_PASSWORD_FORMAT_INVALID("20020", "新密码长度需为 6-64 个字符"),
    PHOTO_NOT_EXIST("20021", "照片不存在或已被删除"),
    PHOTO_CATEGORY_NOT_EXIST("20022", "照片分类不存在"),
    PHOTO_CATEGORY_DUPLICATE("20023", "照片分类名称已存在"),
    PHOTO_CATEGORY_IN_USE("20024", "该照片分类下仍有照片，无法删除"),
    ANNIVERSARY_NOT_EXIST("20025", "纪念日不存在或已被删除"),
    MESSAGE_DELETE_FORBIDDEN("20026", "只能删除自己发布的留言"),
    MESSAGE_REPLY_DELETE_FORBIDDEN("20027", "只能删除自己发布的回复"),
    WECHAT_LOGIN_FAILED("20028", "微信登录失败，请稍后重试"),
    WECHAT_CONFIG_INVALID("20029", "微信登录配置不完整"),
    USERNAME_CHANGE_TOO_FREQUENT("20030", "用户名修改后 30 天内不能再次修改"),
    FORBIDDEN("20031", "无权限执行此操作"),
    SPACE_NOT_EXIST("20032", "情侣空间不存在"),
    SPACE_ALREADY_EXISTS("20033", "你已经加入了一个情侣空间"),
    SPACE_NOT_MEMBER("20034", "你不是该情侣空间的成员"),
    SPACE_STATUS_NOT_ALLOWED("20035", "当前空间状态不允许此操作"),
    SPACE_MEMBER_LIMIT("20036", "情侣空间成员人数已达上限"),
    SPACE_CREATE_FAILED("20037", "创建情侣空间失败，请稍后重试"),
    USER_ALREADY_IN_SPACE("20038", "该账号已加入其他情侣空间，无法重复加入"),
    ALREADY_SPACE_MEMBER("20039", "你已经是该情侣空间的成员"),
    INVITATION_NOT_EXIST("20040", "邀请不存在或链接已失效"),
    INVITATION_EXPIRED("20041", "邀请已过期"),
    INVITATION_NOT_PENDING("20042", "邀请已被撤销或已处理"),
    INVITATION_ALREADY_ACCEPTED("20043", "邀请已被接受"),
    INVITATION_FORBIDDEN("20044", "无权处理该邀请"),
    RESTORE_NOT_REQUIRED("20045", "当前空间无需恢复"),
    SPACE_NOT_PUBLIC("20046", "该情侣空间未公开"),
    SPACE_FROZEN("20047", "该情侣空间已冻结"),
    SPACE_ARCHIVED("20048", "该情侣空间已归档"),
    SPACE_NOT_ACCESSIBLE("20049", "该情侣空间当前不可访问"),
    SPACE_LEAVE_REQUIRES_RESTORE("20051", "冻结或归档的空间需先恢复才能解绑"),
    SPACE_FROZEN_OR_ARCHIVED_NOT_PUBLIC("20052", "冻结或归档的空间不能公开"),
    SPACE_NOT_TWO_MEMBERS("20053", "情侣空间尚未完成两人绑定，不能公开"),
    SPACE_UNBIND_ALREADY_PENDING("20054", "已有待处理的解绑申请"),
    SPACE_UNBIND_NOT_PENDING("20055", "没有待处理的解绑申请"),
    SPACE_UNBIND_NOT_PARTNER("20056", "只有另一方成员可以处理解绑申请"),
    SPACE_UNBIND_ALREADY_RESOLVED("20057", "解绑申请已处理"),
    SPACE_UNBOUND("20058", "情侣空间已完成解绑"),
    SPACE_UNBIND_NOT_REQUESTER("20059", "当前用户不是解绑申请发起人"),
    SPACE_UNBIND_CANNOT_CANCEL("20060", "当前用户不能取消该解绑申请"),
    SPACE_RESTORE_NOT_ALLOWED("20061", "只有双方已解绑的情侣空间才能人工恢复"),
    SPACE_RESTORE_MEMBER_INVALID("20062", "情侣空间历史成员不完整或仍处于有效状态，无法人工恢复"),
    SPACE_UNBIND_REQUIRES_PARTNER("20063", "另一半加入后才能申请解绑"),
    SPACE_UPDATE_NOT_ALLOWED("20064", "只有等待另一半加入时才能编辑空间信息"),
    SPACE_CONTENT_EDIT_NOT_ALLOWED("20065", "当前空间状态或成员身份不允许编辑内容"),
    SPACE_HOME_CONFIG_KEY_NOT_ALLOWED("20066", "不支持的空间首页配置项"),
    SPACE_CONTENT_NOT_IN_SPACE("20067", "内容不属于当前情侣空间"),
    SPACE_CHAPTER_NOT_EMPTY("20068", "章节下仍有故事，无法删除"),
    SPACE_CONTENT_PUBLISH_NOT_ALLOWED("20069", "空间完成两人绑定后才能公开内容"),
    SPACE_IMAGE_INVALID("20070", "图片仅支持 JPG、PNG、WebP 或 GIF，且不能超过 5MB"),
    CHAPTER_NAME_DUPLICATE("20071", "章节名称已存在"),
    CONTENT_TYPE_NOT_SUPPORTED("20072", "不支持的内容类型"),
    CONTENT_NOT_IN_SPACE("20073", "内容不存在或不属于所请求的情侣空间"),
    CONTENT_CROSS_SPACE_FORBIDDEN("20074", "缺少跨空间查询权限，请先选择情侣空间"),
    CONTENT_OPERATION_NOT_SUPPORTED("20075", "该内容类型不支持此治理操作"),
    CONTENT_ALREADY_DELETED("20076", "内容已被逻辑删除"),
    REASON_REQUIRED("20077", "请填写操作原因"),
    SPACE_REVIEW_NOT_EXIST("20078", "审核提交不存在或已失效"),
    SPACE_REVIEW_NOT_PENDING("20079", "该审核提交已处理，请刷新列表"),
    SPACE_REVIEW_REVISION_CONFLICT("20080", "审核对象已更新，请重新审核"),
    SPACE_REVIEW_ALREADY_PENDING("20081", "已有待审核的修改，请等待审核完成"),
    SPACE_REVIEW_SNAPSHOT_INVALID("20082", "审核快照已失效，请重新提交"),
    SPACE_REVIEW_TARGET_NOT_FOUND("20083", "审核目标内容不存在或已被删除"),
    AUDIT_LOG_NOT_SUPPORTED("20084", "操作审计记录失败"),
    PAGE_VIEW_EVENT_INVALID("20085", "页面浏览上报无效"),
    PAGE_VIEW_TOO_FREQUENT("20086", "页面浏览上报过于频繁，请稍后再试"),
    ACTIVITY_RANGE_INVALID("20087", "统计区间不合法，请检查开始和结束日期"),
    ACTIVITY_RANGE_TOO_LARGE("20088", "统计区间最长支持90天"),
    SPACE_MEMBERSHIP_CONFLICT("20089", "该账号存在多个有效情侣空间，请先处理空间冲突后再操作"),
    SPACE_RESTORE_CONFLICT("20090", "存在无法自动处理的冲突空间，请先处理后再恢复"),
    SPACE_REVIEW_ITEM_NOT_PENDING("20091", "该审核项已被处理，请刷新后重试"),
    SPACE_DESTROY_NOT_ALLOWED("20092", "当前空间不满足销毁条件"),
    SPACE_DESTROY_NOT_CREATOR("20093", "只有情侣空间创建者才能销毁空间"),
    SPACE_DESTROY_PARTNER_JOINED("20094", "另一半已加入情侣空间，不能再销毁"),
    SPACE_DESTROY_STATUS_NOT_ALLOWED("20095", "只有等待另一半加入的空间才能销毁"),
    SPACE_DESTROYED("20096", "情侣空间已销毁，只有管理员可以从留档恢复"),
    SPACE_ARCHIVE_NOT_EXIST("20097", "空间销毁留档不存在"),
    SPACE_ARCHIVE_ALREADY_RESTORED("20098", "该留档已恢复，请刷新列表"),
    SPACE_ARCHIVE_SNAPSHOT_INVALID("20099", "空间留档数据损坏，无法恢复"),
    SPACE_ARCHIVE_RESTORE_CONFLICT("20100", "恢复冲突：空间或成员数据与留档不一致"),
    SPACE_ARCHIVE_DATA_MISSING("20101", "恢复失败：留档中的部分数据已不存在"),
    /**
     * 另一半曾经加入过该空间（历史成员关系里存在已退出的另一方）。
     *
     * <p>销毁只允许发生在「另一半从未加入」的单人空间。仅按当前有效成员数=1 判断会把
     * 「另一半加入后又退出」的空间误判成从未加入，因此必须结合成员历史。</p>
     */
    SPACE_DESTROY_PARTNER_HISTORY("20102", "另一半曾加入过该情侣空间，不能按「尚未加入」销毁"),
    /**
     * 延迟到达的旧销毁请求指向的情侣空间已不是当前空间。
     *
     * <p>客户端可以带上发起销毁时展示的 spaceId；服务端据此拒绝已经过期的目标，
     * 避免旧请求误操作用户随后创建的新空间。</p>
     */
    SPACE_DESTROY_TARGET_CHANGED("20103", "销毁目标已变化，请刷新空间状态后重试"),

    // ----------- 邮箱绑定与邮箱登录 -----------
    EMAIL_FORMAT_INVALID("20104", "邮箱格式不正确，请检查后重试"),
    EMAIL_ALREADY_BOUND("20105", "该邮箱已被其他账号绑定"),
    EMAIL_NOT_BOUND("20106", "当前账号还没有绑定邮箱"),
    EMAIL_VERIFY_CODE_INVALID("20107", "验证码不正确或已失效，请重新获取"),
    EMAIL_VERIFY_CODE_TOO_MANY_ATTEMPTS("20108", "验证码错误次数过多，请重新获取验证码"),
    EMAIL_VERIFY_CODE_SEND_TOO_FREQUENT("20109", "验证码发送过于频繁，请稍后再试"),
    EMAIL_SEND_FAILED("20110", "验证码邮件发送失败，请稍后重试"),
    EMAIL_LOGIN_NOT_ALLOWED("20111", "该账号不支持邮箱登录"),
    EMAIL_VERIFY_SCENE_INVALID("20112", "不支持的验证码用途"),
    USERNAME_FORMAT_INVALID("20113", "用户名需为 4-20 位英文字母、数字或下划线，且至少包含一个英文字母"),
    SPACE_PLAZA_ORDER_INVALID("20114", "广场排序值必须是 0-999999 的整数"),
    SPACE_PLAZA_ORDER_TARGET_CHANGED("20115", "部分空间已不再公开或状态已变化，请刷新后重试"),
    OPERATION_LOG_NOT_EXIST("20116", "操作日志不存在"),
    PLAZA_CLOSED("20117", "恋爱广场已关闭"),
    PLAZA_SWITCH_READONLY("20118", "恋爱广场开关由管理台的开关按钮统一维护，请勿在平台配置中编辑"),

    ;

    // 异常码
    private String errorCode;
    // 错误信息
    private String errorMessage;
}
