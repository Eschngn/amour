package com.chengliuxiang.amour.common.utils;

import cn.hutool.core.util.StrUtil;
import com.chengliuxiang.amour.common.enums.ResponseCodeEnum;
import com.chengliuxiang.amour.common.exception.BizException;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.regex.Pattern;

/**
 * 相册笔记图片集合的统一读写规则。
 *
 * <p>对外字段统一为 {@code images}（有序 JSON 字符串数组，{@code images[0]} 即封面），
 * 同时保留 {@code url} 作为封面派生值以兼容既有读取方。
 * 本类放在 amour-common，供用户端、后台与管理端共用，避免三处各写一套校验导致语义漂移。</p>
 */
public final class PhotoImages {

    /** 相册笔记最多 9 张图片。 */
    public static final int MAX_SIZE = 9;

    /** 单张图片地址最大长度，与 photo.url 列宽（500）保持一致。 */
    public static final int MAX_URL_LENGTH = 500;

    /** 与既有 SafeImageUrlValidator 完全一致的安全图片地址正则。 */
    private static final Pattern SAFE_IMAGE_URL = Pattern.compile("^(https?://|/)[^\\s]*$",
            Pattern.CASE_INSENSITIVE);

    private PhotoImages() {
    }

    /**
     * 保存前的图集归一化与校验。
     *
     * <p>规则：去空串、trim、保序去重；允许 1..9 张；每张不超过 500 字符且必须匹配安全图片地址正则。
     * 客户端只传旧字段 {@code url}（images 为空）时按单图笔记兼容。</p>
     *
     * @param images    客户端传入的图集，可为 null
     * @param legacyUrl 旧客户端的单图字段，可为 null
     * @return 校验通过的有序图集，长度 1..9
     * @throws BizException 数量、长度或格式不合法时抛出 PARAM_NOT_VALID
     */
    public static List<String> normalizeForSave(List<String> images, String legacyUrl) {
        LinkedHashSet<String> trimmed = new LinkedHashSet<>();
        if (images != null) {
            for (String image : images) {
                String value = StrUtil.trim(image);
                if (StrUtil.isNotBlank(value)) {
                    trimmed.add(value);
                }
            }
        }
        if (trimmed.isEmpty()) {
            // 旧客户端只传 url：按单图笔记兼容。
            String fallback = StrUtil.trim(legacyUrl);
            if (StrUtil.isNotBlank(fallback)) {
                trimmed.add(fallback);
            }
        }
        if (trimmed.isEmpty()) {
            throw new BizException(ResponseCodeEnum.PARAM_NOT_VALID.getErrorCode(),
                    "相册笔记至少需要 1 张图片");
        }
        if (trimmed.size() > MAX_SIZE) {
            throw new BizException(ResponseCodeEnum.PARAM_NOT_VALID.getErrorCode(),
                    "相册最多 " + MAX_SIZE + " 张图片");
        }
        List<String> normalized = new ArrayList<>(trimmed);
        for (String value : normalized) {
            if (value.length() > MAX_URL_LENGTH) {
                throw new BizException(ResponseCodeEnum.PARAM_NOT_VALID.getErrorCode(),
                        "图片地址不能超过 " + MAX_URL_LENGTH + " 个字符");
            }
            if (!SAFE_IMAGE_URL.matcher(value).matches()) {
                throw new BizException(ResponseCodeEnum.PARAM_NOT_VALID.getErrorCode(),
                        "图片地址格式不合法，只支持 http(s):// 或站内绝对路径");
            }
        }
        return normalized;
    }

    /**
     * 读取侧图集解析：photo_image 有行则用它，否则回退为 url 组成的单元素列表（旧数据兼容）。
     *
     * @param storedImages photo_image 中读到的有序图集，可为 null 或空
     * @param url          笔记行上的封面派生值，可为 null
     * @return 永不为 null 的有序图集（可能为空列表：两者都没有可用地址时）
     */
    public static List<String> resolveForRead(List<String> storedImages, String url) {
        if (storedImages != null && !storedImages.isEmpty()) {
            List<String> cleaned = new ArrayList<>(storedImages.size());
            for (String image : storedImages) {
                String value = StrUtil.trim(image);
                if (StrUtil.isNotBlank(value)) {
                    cleaned.add(value);
                }
            }
            if (!cleaned.isEmpty()) {
                return cleaned;
            }
        }
        String cover = StrUtil.trim(url);
        return StrUtil.isBlank(cover) ? Collections.emptyList() : Collections.singletonList(cover);
    }

    /** 封面派生值：图集第一张；空图集返回空串。 */
    public static String coverOf(List<String> images) {
        if (images == null || images.isEmpty()) {
            return "";
        }
        return StrUtil.nullToEmpty(StrUtil.trim(images.get(0)));
    }
}
