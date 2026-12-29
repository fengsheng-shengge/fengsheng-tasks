/* 自动生成，请勿手改。来源：academy/decor-stage-loop.mjs（scripts/gen_decor_stages.mjs） */
window.DECOR_STAGES_BY_POSITION = {
  "DSGN": [
    {
      "key": "d1",
      "name": "现场勘测",
      "positionId": "DESIGNER",
      "dim": "DIM-2"
    },
    {
      "key": "d2",
      "name": "全案方案",
      "positionId": "DESIGNER",
      "dim": "DIM-3"
    },
    {
      "key": "d3",
      "name": "合同&报价",
      "positionId": "DESIGNER",
      "dim": "DIM-4"
    },
    {
      "key": "d4",
      "name": "硬装交底",
      "positionId": "DESIGNER",
      "dim": "DIM-5"
    },
    {
      "key": "d5",
      "name": "软装定制",
      "positionId": "DESIGNER",
      "dim": "DIM-3"
    },
    {
      "key": "d6",
      "name": "验收交付",
      "positionId": "DESIGNER",
      "dim": "DIM-6"
    }
  ],
  "MGR": [
    {
      "key": "m1",
      "name": "预算管控",
      "positionId": "PM_DECOR",
      "dim": "DIM-5"
    },
    {
      "key": "m2",
      "name": "团队协调",
      "positionId": "PM_DECOR",
      "dim": "DIM-5"
    },
    {
      "key": "m3",
      "name": "工期推进",
      "positionId": "PM_DECOR",
      "dim": "DIM-5"
    },
    {
      "key": "m4",
      "name": "质量巡检",
      "positionId": "PM_DECOR",
      "dim": "DIM-5"
    }
  ],
  "TRADES": [
    {
      "key": "t0",
      "name": "放线工",
      "positionId": "CRAFTSMAN",
      "dim": "DIM-5"
    },
    {
      "key": "t1",
      "name": "水电工",
      "positionId": "CRAFTSMAN",
      "dim": "DIM-5"
    },
    {
      "key": "t2",
      "name": "泥瓦工",
      "positionId": "CRAFTSMAN",
      "dim": "DIM-5"
    },
    {
      "key": "t3",
      "name": "木工",
      "positionId": "CRAFTSMAN",
      "dim": "DIM-5"
    },
    {
      "key": "t4",
      "name": "油漆工",
      "positionId": "CRAFTSMAN",
      "dim": "DIM-6"
    }
  ],
  "PROJ": [
    {
      "key": "p1",
      "name": "现场复核与进场准备",
      "positionId": "FOREMAN",
      "dim": "DIM-5"
    },
    {
      "key": "p2",
      "name": "拆改、图纸与材料交接",
      "positionId": "FOREMAN",
      "dim": "DIM-5"
    },
    {
      "key": "p3",
      "name": "水电隐蔽与施工组织",
      "positionId": "FOREMAN",
      "dim": "DIM-5"
    },
    {
      "key": "p4",
      "name": "泥木吊顶与中期整改",
      "positionId": "FOREMAN",
      "dim": "DIM-5"
    },
    {
      "key": "p5",
      "name": "油漆安装与硬装检查",
      "positionId": "FOREMAN",
      "dim": "DIM-6"
    },
    {
      "key": "p6",
      "name": "竣工交付与质保交接",
      "positionId": "FOREMAN",
      "dim": "DIM-6"
    }
  ],
  "QA": [
    {
      "key": "q1",
      "name": "材料与成品进场验收",
      "positionId": "QA_INSPECTOR",
      "dim": "DIM-5"
    },
    {
      "key": "q2",
      "name": "水电与防水隐蔽验收",
      "positionId": "QA_INSPECTOR",
      "dim": "DIM-5"
    },
    {
      "key": "q3",
      "name": "泥木中期质量检查",
      "positionId": "QA_INSPECTOR",
      "dim": "DIM-5"
    },
    {
      "key": "q4",
      "name": "竣工资料与整改复核",
      "positionId": "QA_INSPECTOR",
      "dim": "DIM-6"
    }
  ]
};

// 岗位归一化：与 decor-stage-loop 的 POSITION_ALIASES / ROLE_ID_BY_POSITION 同源生成，
// Classic 页面（exam / care-test / context-links / home-design）统一走这两个函数，不另写映射表。
window.DECOR_POSITION_ALIASES = {
  "DSGN": "DSGN",
  "DESIGNER": "DSGN",
  "PROJ": "PROJ",
  "FOREMAN": "PROJ",
  "MGR": "MGR",
  "PM_DECOR": "MGR",
  "PROJ_MGR": "MGR",
  "TRADES": "TRADES",
  "CRAFTSMAN": "TRADES",
  "QA": "QA",
  "QA_INSPECTOR": "QA"
};
window.DECOR_ROLE_ID_BY_POSITION = {
  "DSGN": "DESIGNER",
  "PROJ": "FOREMAN",
  "MGR": "PM_DECOR",
  "TRADES": "CRAFTSMAN",
  "QA": "QA_INSPECTOR"
};
window.decorNormalizePosition = function (value) {
  var raw = typeof value === 'string' ? value.trim().toUpperCase() : '';
  return window.DECOR_POSITION_ALIASES[raw] || '';
};
window.decorRoleIdOf = function (value) {
  var key = window.decorNormalizePosition(value) || (typeof value === 'string' ? value.trim().toUpperCase() : '');
  return window.DECOR_ROLE_ID_BY_POSITION[key] || '';
};
