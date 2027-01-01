// level-whitebox 测试角色的默认游戏模式（跑关测试用）。
#pragma once

#include "CoreMinimal.h"
#include "GameFramework/GameModeBase.h"
#include "WBTestGameMode.generated.h"

UCLASS()
class AWBTestGameMode : public AGameModeBase
{
	GENERATED_BODY()

public:
	AWBTestGameMode();
};
