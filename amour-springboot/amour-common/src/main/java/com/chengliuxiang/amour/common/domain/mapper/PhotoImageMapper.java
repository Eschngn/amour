package com.chengliuxiang.amour.common.domain.mapper;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.chengliuxiang.amour.common.domain.dos.PhotoImageDO;

import java.util.Collection;
import java.util.List;

/**
 * 相册笔记图片 Mapper。
 *
 * <p>所有读写都必须带 spaceId 条件，避免跨空间越权；spaceId 由服务端从登录态推导。</p>
 */
public interface PhotoImageMapper extends BaseMapper<PhotoImageDO> {

    /** 读取单条笔记的图片，按展示顺序返回。 */
    default List<PhotoImageDO> selectByPhotoId(Long spaceId, Long photoId) {
        return selectList(new LambdaQueryWrapper<PhotoImageDO>()
                .eq(PhotoImageDO::getSpaceId, spaceId)
                .eq(PhotoImageDO::getPhotoId, photoId)
                .orderByAsc(PhotoImageDO::getSortOrder)
                .orderByAsc(PhotoImageDO::getId));
    }

    /**
     * 批量读取多条笔记的图片，按展示顺序返回。
     *
     * <p>调用方按 photoId 分组即可，避免列表页 N+1 查询。</p>
     */
    default List<PhotoImageDO> selectByPhotoIds(Long spaceId, Collection<Long> photoIds) {
        if (photoIds == null || photoIds.isEmpty()) {
            return java.util.Collections.emptyList();
        }
        return selectList(new LambdaQueryWrapper<PhotoImageDO>()
                .eq(PhotoImageDO::getSpaceId, spaceId)
                .in(PhotoImageDO::getPhotoId, photoIds)
                .orderByAsc(PhotoImageDO::getSortOrder)
                .orderByAsc(PhotoImageDO::getId));
    }

    /** 整组替换前先删掉该笔记原有图片。 */
    default int deleteByPhotoId(Long spaceId, Long photoId) {
        return delete(new LambdaQueryWrapper<PhotoImageDO>()
                .eq(PhotoImageDO::getSpaceId, spaceId)
                .eq(PhotoImageDO::getPhotoId, photoId));
    }

    /** 批量插入一组图片；调用方保证 spaceId / photoId / sortOrder 已由服务端写入。 */
    default int insertBatch(List<PhotoImageDO> images) {
        if (images == null || images.isEmpty()) {
            return 0;
        }
        int affected = 0;
        for (PhotoImageDO image : images) {
            affected += insert(image);
        }
        return affected;
    }

    /** 销毁留档：读取空间内全部相册图片。 */
    default List<PhotoImageDO> selectAllBySpaceIdForArchive(Long spaceId) {
        return selectList(new LambdaQueryWrapper<PhotoImageDO>()
                .eq(PhotoImageDO::getSpaceId, spaceId)
                .orderByAsc(PhotoImageDO::getId));
    }

    default int insertForArchiveRestore(PhotoImageDO image) {
        return insert(image);
    }
}
