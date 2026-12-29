package com.chengliuxiang.amour.admin.util;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * 按现有前台/小程序接口定义，将操作日志的 request_path 与 http_method 映射为具体请求名称。
 *
 * <p>仅用于管理端只读展示，不参与鉴权或业务判断；未知接口回退为“未知接口（方法 路径）”。</p>
 */
public final class OperationLogRequestNameResolver {

    private static final Map<String, String> REQUEST_NAMES;

    static {
        Map<String, String> names = new LinkedHashMap<>();
        names.put("POST /analytics/page-view", "上报页面浏览");
        names.put("POST /gallery/switch", "查询恋爱广场开关");
        names.put("POST /admin/space/plaza-switch/query", "查询恋爱广场开关（后台）");
        names.put("POST /admin/space/plaza-switch/update", "调整恋爱广场开关（后台）");
        names.put("POST /gallery/spaces", "恋爱广场公开空间分页");
        names.put("POST /gallery/space/detail", "恋爱广场公开空间详情");
        names.put("POST /gallery/space/story/detail", "恋爱广场公开故事详情");
        names.put("POST /login/challenge", "获取用户登录挑战码");
        names.put("POST /login/userLogin", "用户登录");
        names.put("POST /login/wechat", "微信登录");
        names.put("POST /login/wechatLogin", "微信登录");
        names.put("POST /login/email/code/send", "发送登录邮箱验证码");
        names.put("POST /login/emailPasswordLogin", "邮箱密码登录");
        names.put("POST /login/emailCodeLogin", "邮箱验证码登录");
        names.put("POST /login/logout", "用户退出登录");
        names.put("POST /login/status", "查询登录状态");
        names.put("POST /space/create", "创建情侣空间");
        names.put("POST /space/status", "查看当前空间状态");
        names.put("POST /space/update", "编辑情侣空间基础信息");
        names.put("POST /space/invitation/create", "创建空间邀请");
        names.put("POST /space/invitation/list", "查看当前空间邀请");
        names.put("POST /space/invitation/received", "查看我收到的邀请");
        names.put("POST /space/invitation/revoke", "撤销空间邀请");
        names.put("POST /space/invitation/preview", "预览空间邀请");
        names.put("POST /space/invitation/accept", "接受空间邀请");
        names.put("POST /space/freeze", "冻结情侣空间");
        names.put("POST /space/restore/confirm", "确认恢复情侣空间");
        names.put("POST /space/leave", "发起解绑申请（旧 /space/leave 兼容入口）");
        names.put("POST /space/unbind/request", "发起情侣空间解绑申请");
        names.put("POST /space/unbind/cancel", "取消情侣空间解绑申请");
        names.put("POST /space/unbind/reject", "拒绝情侣空间解绑申请");
        names.put("POST /space/unbind/confirm", "确认情侣空间解绑申请");
        names.put("POST /space/destroy", "创建者销毁情侣空间（另一半未加入）");
        names.put("POST /space/visibility", "设置情侣空间公开状态");
        names.put("POST /space/home/query", "查询当前空间首页数据");
        names.put("POST /space/home/save", "保存当前空间首页数据");
        names.put("POST /space/home/cover/save", "设置当前空间封面照片");
        names.put("POST /space/media/upload", "用户端空间图片上传");
        names.put("GET /space/review/status", "查看空间公开审核状态");
        names.put("POST /space/review/resubmit", "重新提交空间公开审核");
        names.put("POST /user/profile", "查询用户个人资料");
        names.put("POST /user/profile/update", "修改个人资料");
        names.put("POST /user/profile/avatar", "修改用户头像");
        names.put("POST /user/password/change", "修改密码");
        names.put("POST /user/email/code/send", "发送邮箱验证码");
        names.put("POST /user/email/bind", "绑定或更换邮箱");
        names.put("POST /user/email/clear", "清除已绑定邮箱");
        names.put("POST /story/milestones", "首页获取故事里程碑数据");
        names.put("POST /story/overview", "获取故事模块全量数据");
        names.put("POST /story/getStoryByChapterId", "根据章节ID获取故事");
        names.put("POST /story/detail", "获取故事详情（含前后篇）");
        names.put("POST /story/manage/chapters", "空间故事章节管理列表");
        names.put("POST /story/manage/chapter/save", "新增或编辑空间故事章节");
        names.put("POST /story/manage/chapter/order", "批量调整空间故事章节顺序");
        names.put("POST /story/manage/chapter/delete", "删除空间故事章节");
        names.put("POST /story/manage/nodes", "空间故事节点管理列表");
        names.put("POST /story/manage/node/save", "新增或编辑空间故事节点");
        names.put("POST /story/manage/node/order", "批量调整章节内故事顺序");
        names.put("POST /story/manage/node/global-order", "批量调整全部故事全局顺序");
        names.put("POST /story/manage/node/delete", "删除空间故事节点");
        names.put("POST /anniversary/list", "查询前台纪念日列表");
        names.put("POST /anniversary/manage/list", "空间纪念日管理列表");
        names.put("POST /anniversary/manage/save", "新增或编辑空间纪念日");
        names.put("POST /anniversary/manage/order", "批量调整空间纪念日顺序");
        names.put("POST /anniversary/manage/delete", "删除空间纪念日");
        names.put("POST /photo/page", "前台分页查询相册照片");
        names.put("POST /photo/cover", "查询前台相册封面");
        names.put("POST /photo/categories", "查询前台相册分类");
        names.put("POST /photo/manage/categories", "空间相册分类管理列表");
        names.put("POST /photo/manage/category/save", "新增或编辑空间相册分类");
        names.put("POST /photo/manage/category/order", "批量调整空间相册分类顺序");
        names.put("POST /photo/manage/category/delete", "删除空间相册分类");
        names.put("POST /photo/manage/page", "空间相册照片管理分页");
        names.put("POST /photo/manage/photo/save", "新增或编辑空间相册照片");
        names.put("POST /photo/manage/photo/sort-list", "查询指定分类的完整照片排序列表");
        names.put("POST /photo/manage/photo/order", "批量调整分类内照片顺序");
        names.put("POST /photo/manage/photo/global-order", "批量调整全部照片全局顺序");
        names.put("POST /photo/manage/photo/delete", "删除空间相册照片");
        names.put("POST /message/page", "留言分页查询");
        names.put("POST /message/publish", "发布留言");
        names.put("POST /message/reply", "回复留言");
        names.put("POST /message/delete", "删除自己的留言");
        names.put("POST /message/reply/delete", "删除自己的回复");
        names.put("POST /site-config/query", "根据配置键查询网站配置");
        names.put("POST /site-config/query-batch", "批量查询前台默认图片配置");
        REQUEST_NAMES = Collections.unmodifiableMap(names);
    }

    private OperationLogRequestNameResolver() {
    }

    public static String resolve(String requestPath, String httpMethod) {
        String rawPath = requestPath == null ? "" : requestPath.trim();
        if (rawPath.isEmpty()) {
            return "-";
        }
        String method = httpMethod == null ? "" : httpMethod.trim().toUpperCase(Locale.ROOT);
        String lookupPath = normalizeLookupPath(rawPath);
        String direct = REQUEST_NAMES.get(method + " " + lookupPath);
        if (direct != null) {
            return direct;
        }
        if (!method.isEmpty()) {
            return "未知接口（" + method + " " + rawPath + "）";
        }
        return "未知接口（" + rawPath + "）";
    }

    /**
     * 按请求名称字面量包含匹配，返回对应接口的路径候选。
     *
     * <p>每个接口同时生成原始路径、{@code /api} 前缀及尾斜杠变体并去重；
     * 关键字空白或无匹配时返回空集合，由调用方返回空页。</p>
     */
    public static List<String> findNormalizedPathsByRequestName(String requestNameKeyword) {
        String keyword = requestNameKeyword == null ? "" : requestNameKeyword.trim();
        if (keyword.isEmpty()) {
            return Collections.emptyList();
        }
        Set<String> paths = new LinkedHashSet<>();
        for (Map.Entry<String, String> entry : REQUEST_NAMES.entrySet()) {
            if (!entry.getValue().contains(keyword)) {
                continue;
            }
            String key = entry.getKey();
            int separator = key.indexOf(' ');
            addPathCandidates(paths, separator >= 0 ? key.substring(separator + 1) : key);
        }
        if (paths.isEmpty()) {
            return Collections.emptyList();
        }
        return Collections.unmodifiableList(new ArrayList<>(paths));
    }

    private static void addPathCandidates(Set<String> paths, String rawPath) {
        String normalizedPath = normalizeLookupPath(rawPath);
        if (normalizedPath.isEmpty()) {
            return;
        }
        String basePath = normalizedPath.startsWith("/") ? normalizedPath : "/" + normalizedPath;
        paths.add(basePath);
        if ("/".equals(basePath)) {
            paths.add("/api");
            paths.add("/api/");
            return;
        }
        paths.add(basePath + "/");
        paths.add("/api" + basePath);
        paths.add("/api" + basePath + "/");
    }

    private static String normalizeLookupPath(String rawPath) {
        String path = rawPath;
        int queryIndex = path.indexOf('?');
        if (queryIndex >= 0) {
            path = path.substring(0, queryIndex);
        }
        if (path.startsWith("/api/")) {
            path = path.substring(4);
        } else if ("/api".equals(path)) {
            path = "/";
        }
        while (path.length() > 1 && path.endsWith("/")) {
            path = path.substring(0, path.length() - 1);
        }
        return path;
    }
}
