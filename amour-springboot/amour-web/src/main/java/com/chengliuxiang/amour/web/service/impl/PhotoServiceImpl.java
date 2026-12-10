package com.chengliuxiang.amour.web.service.impl;

import com.chengliuxiang.amour.common.domain.dos.PhotoCategoryDO;
import com.chengliuxiang.amour.common.domain.dos.PhotoDO;
import com.chengliuxiang.amour.common.domain.dos.PhotoImageDO;
import com.chengliuxiang.amour.common.domain.mapper.PhotoCategoryMapper;
import com.chengliuxiang.amour.common.domain.mapper.PhotoImageMapper;
import com.chengliuxiang.amour.common.domain.mapper.PhotoMapper;
import com.chengliuxiang.amour.common.model.PageResult;
import com.chengliuxiang.amour.common.utils.PhotoImages;
import com.chengliuxiang.amour.common.utils.Response;
import com.chengliuxiang.amour.web.model.vo.photo.PhotoCategoryVO;
import com.chengliuxiang.amour.web.model.vo.photo.PhotoPageItemVO;
import com.chengliuxiang.amour.web.model.vo.photo.PhotoPageQueryReqVO;
import com.chengliuxiang.amour.web.service.PhotoService;
import com.chengliuxiang.amour.web.service.SpaceContentAccessService;
import org.springframework.stereotype.Service;

import javax.annotation.Resource;
import java.util.Collection;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.function.Function;
import java.util.stream.Collectors;

@Service
public class PhotoServiceImpl implements PhotoService {

    private static final long DEFAULT_PAGE_SIZE = 8L;
    private static final long MAX_PAGE_SIZE = 50L;
    @Resource
    private PhotoMapper photoMapper;

    @Resource
    private PhotoCategoryMapper photoCategoryMapper;

    @Resource
    private PhotoImageMapper photoImageMapper;

    @Resource
    private SpaceContentAccessService spaceContentAccessService;

    @Override
    public Response<PageResult<PhotoPageItemVO>> pagePhotos(PhotoPageQueryReqVO reqVO) {
        long current = normalizeCurrent(reqVO.getCurrent());
        long size = normalizeSize(reqVO.getSize());
        Long spaceId = requireCurrentSpaceId();

        com.baomidou.mybatisplus.core.metadata.IPage<PhotoDO> photoPage = photoMapper.selectSpacePage(
                current, size, spaceId, reqVO.getPhotoCategoryId());
        Map<Long, PhotoCategoryDO> categoryMap = loadCategoryMap(spaceId, photoPage.getRecords());
        Map<Long, List<String>> imageMap = loadImageMap(spaceId, photoPage.getRecords());
        List<PhotoPageItemVO> records = photoPage.getRecords().stream()
                .map(photo -> buildPhotoVO(photo, categoryMap.get(photo.getPhotoCategoryId()),
                        imageMap.get(photo.getId())))
                .collect(Collectors.toList());

        return Response.success(PageResult.<PhotoPageItemVO>builder()
                .current(photoPage.getCurrent())
                .size(photoPage.getSize())
                .total(photoPage.getTotal())
                .records(records)
                .build());
    }

    @Override
    public Response<PhotoPageItemVO> findCoverPhoto() {
        Long spaceId = requireCurrentSpaceId();
        PhotoDO coverPhoto = photoMapper.selectCoverPhoto(spaceId);
        if (coverPhoto == null) {
            return Response.success(null);
        }
        return Response.success(buildPhotoVO(
                coverPhoto, photoCategoryMapper.findCategoryById(spaceId, coverPhoto.getPhotoCategoryId()),
                loadImageMap(spaceId, Collections.singletonList(coverPhoto)).get(coverPhoto.getId())));
    }

    @Override
    public Response<List<PhotoCategoryVO>> listCategories() {
        Long spaceId = requireCurrentSpaceId();
        List<PhotoCategoryVO> categories = photoCategoryMapper.selectEnabledBySpaceId(spaceId)
                .stream()
                .map(category -> PhotoCategoryVO.builder()
                        .id(category.getId())
                        .categoryName(category.getCategoryName())
                        .sortOrder(category.getSortOrder())
                        .build())
                .collect(Collectors.toList());
        return Response.success(categories);
    }

    private Long requireCurrentSpaceId() {
        // 统一由授权服务校验登录态、有效成员关系与空间状态。
        return spaceContentAccessService.requireReadableSpaceId();
    }

    private long normalizeCurrent(Long current) {
        return current == null || current < 1 ? 1L : current;
    }

    private long normalizeSize(Long size) {
        if (size == null || size < 1) {
            return DEFAULT_PAGE_SIZE;
        }
        return Math.min(size, MAX_PAGE_SIZE);
    }

    private Map<Long, PhotoCategoryDO> loadCategoryMap(Long spaceId, List<PhotoDO> photos) {
        List<Long> categoryIds = photos.stream()
                .map(PhotoDO::getPhotoCategoryId)
                .filter(Objects::nonNull)
                .distinct()
                .collect(Collectors.toList());
        if (categoryIds.isEmpty()) {
            return Collections.emptyMap();
        }
        return photoCategoryMapper.findByIds(spaceId, categoryIds).stream()
                .collect(Collectors.toMap(PhotoCategoryDO::getId, Function.identity()));
    }

    private PhotoPageItemVO buildPhotoVO(PhotoDO photo, PhotoCategoryDO category,
                                         List<String> storedImages) {
        // 读取侧兼容：photo_image 无行（旧单图数据）时回退为 url 组成的单元素列表。
        List<String> images = PhotoImages.resolveForRead(storedImages, photo.getUrl());
        return PhotoPageItemVO.builder()
                .id(photo.getId())
                .title(photo.getTitle())
                .description(photo.getDescription())
                .photoCategoryId(photo.getPhotoCategoryId())
                .categoryName(category == null ? "未分类" : category.getCategoryName())
                .url(PhotoImages.coverOf(images))
                .images(images)
                .takenTime(photo.getTakenTime())
                .showTime(photo.getShowTime() == null || photo.getShowTime())
                .location(photo.getLocation())
                .build();
    }

    /** 批量读取图集，按 photoId 分组，避免列表页 N+1。 */
    private Map<Long, List<String>> loadImageMap(Long spaceId, Collection<PhotoDO> photos) {
        List<Long> photoIds = photos == null ? Collections.emptyList()
                : photos.stream().map(PhotoDO::getId).filter(Objects::nonNull)
                .distinct().collect(Collectors.toList());
        if (photoIds.isEmpty()) {
            return Collections.emptyMap();
        }
        return photoImageMapper.selectByPhotoIds(spaceId, photoIds).stream()
                .collect(Collectors.groupingBy(PhotoImageDO::getPhotoId,
                        LinkedHashMap::new,
                        Collectors.mapping(PhotoImageDO::getUrl, Collectors.toList())));
    }
}
